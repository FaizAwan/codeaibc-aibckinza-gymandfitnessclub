/*
 * CodeAIBC preview runner
 * Boots Pyodide, installs the Django dependencies from requirements.txt,
 * loads the Python bootstrap, then renders the website pages in the preview frame.
 * Every fetch path is relative so the site works when published in a sub-folder.
 */

const PYODIDE_VERSION = "0.26.4";
const PYODIDE_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
const PROJECT_DIR = "/home/pyodide/project";
const BOOTSTRAP_PATH = `${PROJECT_DIR}/preview/pyodide_bootstrap.py`;
const REQUIREMENTS_URL = "./requirements.txt";
const FETCH_TIMEOUT_MS = 15000;
const INSTALL_TIMEOUT_MS = 60000;
const MAX_ATTEMPTS = 2;

/* Packages that cannot run in WebAssembly; skipped with a note. */
const SKIP_IN_PREVIEW = new Set(["psycopg2", "psycopg2-binary", "mysqlclient", "pillow", "stripe", "gunicorn"]);

/* Project files copied into the Pyodide filesystem, relative to index.html. */
const PROJECT_FILES = [
  "manage.py",
  "config/__init__.py",
  "config/settings.py",
  "config/urls.py",
  "config/wsgi.py",
  "accounts/__init__.py",
  "accounts/admin.py",
  "accounts/apps.py",
  "accounts/forms.py",
  "accounts/models.py",
  "accounts/permissions.py",
  "accounts/security.py",
  "accounts/urls.py",
  "accounts/views.py",
  "accounts/migrations/__init__.py",
  "tenants/__init__.py",
  "tenants/admin.py",
  "tenants/apps.py",
  "tenants/context_processors.py",
  "tenants/gateways.py",
  "tenants/middleware.py",
  "tenants/models.py",
  "tenants/scoping.py",
  "tenants/services.py",
  "tenants/uploads.py",
  "tenants/urls.py",
  "tenants/views.py",
  "tenants/migrations/__init__.py",
  "website/__init__.py",
  "website/apps.py",
  "website/models.py",
  "website/sitemaps.py",
  "website/urls.py",
  "website/views.py",
  "gym/__init__.py",
  "gym/apps.py",
  "gym/urls.py",
  "superadmin/__init__.py",
  "superadmin/apps.py",
  "superadmin/urls.py",
  "preview/__init__.py",
  "preview/preview_settings.py",
  "preview/pyodide_bootstrap.py",
  "templates/base.html",
  "templates/accounts/login.html",
  "templates/tenants/billing.html",
  "templates/website/home.html",
  "templates/website/features.html",
  "templates/website/pricing.html",
  "templates/website/services.html",
  "templates/website/about.html",
  "templates/website/contact.html",
];

/* Pages rendered in the preview. Each entry is [label, path]. */
const PAGE_LIST = [
  ["home", "/"],
  ["features", "/features/"],
  ["pricing", "/pricing/"],
  ["services", "/services/"],
  ["about", "/about/"],
  ["contact", "/contact/"],
  ["login", "/login/"],
];

/* ---------- DOM helpers ---------- */

const $ = (id) => document.getElementById(id);

const ui = {
  status: () => $("preview-status"),
  statusText: () => $("preview-status-text"),
  progress: () => $("preview-progress"),
  error: () => $("preview-error"),
  errorMessage: () => $("preview-error-message"),
  errorStep: () => $("preview-error-step"),
  errorDetails: () => $("preview-error-details"),
  retry: () => $("preview-retry"),
  frame: () => $("preview"),
};

let pyodideInstance = null;
let lastStep = "";

/* ---------- UI state ---------- */

function setStatus(text, percent) {
  const status = ui.status();
  const label = ui.statusText();
  const bar = ui.progress();
  if (label) label.textContent = text;
  if (bar && typeof percent === "number") bar.value = percent;
  if (status) status.hidden = false;
}

function showError(step, message, details) {
  const status = ui.status();
  const panel = ui.error();
  if (status) status.hidden = true;
  if (ui.errorStep()) ui.errorStep().textContent = step;
  if (ui.errorMessage()) ui.errorMessage().textContent = message;
  if (ui.errorDetails()) ui.errorDetails().textContent = details || "No further details.";
  if (panel) panel.hidden = false;
  if (ui.frame()) ui.frame().hidden = true;
  console.error(`[preview] failed at step "${step}": ${message}`, details || "");
}

function showFrame(html) {
  const status = ui.status();
  const panel = ui.error();
  const frame = ui.frame();
  if (status) status.hidden = true;
  if (panel) panel.hidden = true;
  if (frame) {
    frame.hidden = false;
    frame.classList.add("is-visible");
    frame.srcdoc = html;
  }
}

/* ---------- Network helpers ---------- */

async function fetchText(url) {
  let response;
  try {
    response = await withTimeout(fetch(url, { cache: "no-store" }), FETCH_TIMEOUT_MS, `fetch ${url}`);
  } catch (err) {
    console.error(`[preview] fetch failed: ${url}`, err);
    throw new Error(`Network error while fetching ${url}: ${err.message}`);
  }
  if (!response.ok) {
    console.error(`[preview] fetch ${url} returned HTTP ${response.status} ${response.statusText}`);
    throw new Error(`${url} returned HTTP ${response.status} ${response.statusText}`.trim());
  }
  return response.text();
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/* ---------- Pyodide and packages ---------- */

async function loadRuntime() {
  if (pyodideInstance) return pyodideInstance;
  if (typeof loadPyodide !== "function") {
    throw new Error("Pyodide script did not load. Check your network connection.");
  }
  pyodideInstance = await withTimeout(loadPyodide({ indexURL: PYODIDE_URL }), INSTALL_TIMEOUT_MS, "Pyodide load");
  return pyodideInstance;
}

function parseRequirements(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*/, "").trim())
    .filter((line) => line.length > 0 && !line.startsWith("-"))
    .map((line) => {
      const name = line.split(/[=<>~!\[; ]/)[0].trim();
      return { spec: line, name: name.toLowerCase() };
    });
}

async function installOne(py, pkg, index, total) {
  let lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      setStatus(`Installing ${pkg.name} (${index}/${total}), attempt ${attempt}…`, (index / total) * 60 + 10);
      await withTimeout(py.loadPackage("micropip"), INSTALL_TIMEOUT_MS, "micropip load");
      const micropip = py.pyimport("micropip");
      await withTimeout(micropip.install(pkg.spec), INSTALL_TIMEOUT_MS, `install ${pkg.name}`);
      return;
    } catch (err) {
      lastError = err;
      console.warn(`[preview] install ${pkg.spec} attempt ${attempt} failed`, err);
    }
  }
  throw new Error(`Package "${pkg.name}" could not be installed: ${lastError ? lastError.message : "unknown error"}`);
}

async function installDependencies(py, requirementsText) {
  const all = parseRequirements(requirementsText);
  const skipped = all.filter((pkg) => SKIP_IN_PREVIEW.has(pkg.name));
  const packages = all.filter((pkg) => !SKIP_IN_PREVIEW.has(pkg.name));
  if (skipped.length) {
    console.info("[preview] skipped packages that cannot run in the browser:", skipped.map((p) => p.name));
  }
  for (let i = 0; i < packages.length; i += 1) {
    await installOne(py, packages[i], i + 1, packages.length);
  }
}

/* ---------- Project files ---------- */

async function writeProject(py) {
  py.FS.mkdirTree(PROJECT_DIR);
  for (const path of PROJECT_FILES) {
    const url = `./${path}`;
    const content = await fetchText(url);
    const target = `${PROJECT_DIR}/${path}`;
    const dir = target.substring(0, target.lastIndexOf("/"));
    py.FS.mkdirTree(dir);
    py.FS.writeFile(target, content);
  }
}

/* Load preview/pyodide_bootstrap.py into the Python globals so prepare and render_path exist. */
function loadBootstrap(py) {
  const source = py.FS.readFile(BOOTSTRAP_PATH, { encoding: "utf8" });
  py.runPython(source, { globals: py.globals });
  const missing = ["prepare", "render_path"].filter((name) => !py.globals.has(name));
  if (missing.length) {
    throw new Error(`Bootstrap did not define: ${missing.join(", ")}`);
  }
}

/* ---------- Django boot and rendering ---------- */

async function bootDjango(py) {
  setStatus("Preparing Django…", 75);
  const prepare = py.globals.get("prepare");
  const result = prepare(PROJECT_DIR);
  if (result && result.toString() !== "ok") {
    throw new Error(`Django setup returned: ${result}`);
  }
  setStatus("Running database migrations…", 85);
}

function renderPath(py, path) {
  const render = py.globals.get("render_path");
  return render(path);
}

async function renderPages(py) {
  const failures = [];
  const pages = {};
  for (const [label, path] of PAGE_LIST) {
    try {
      pages[label] = renderPath(py, path);
    } catch (err) {
      console.error(`[preview] route "${label}" (${path}) failed`, err);
      failures.push(`${label} (${path}): ${err.message}`);
    }
  }
  if (!pages.home) {
    throw new Error(`Home page failed to render. ${failures.join("; ")}`);
  }
  if (failures.length) {
    console.warn("[preview] some routes failed:", failures);
  }
  return pages.home;
}

/* ---------- Main flow ---------- */

async function runDjangoPreview() {
  lastStep = "Starting preview";
  try {
    setStatus("Loading Python runtime…", 5);
    lastStep = "Loading Python runtime";
    const py = await loadRuntime();

    lastStep = "Reading requirements.txt";
    setStatus("Reading requirements.txt…", 8);
    const requirements = await fetchText(REQUIREMENTS_URL);

    lastStep = "Writing project files";
    setStatus("Copying project files…", 10);
    await writeProject(py);

    lastStep = "Loading preview bootstrap";
    setStatus("Loading preview bootstrap…", 12);
    loadBootstrap(py);

    lastStep = "Installing Django and dependencies";
    setStatus("Installing Django and dependencies…", 15);
    await installDependencies(py, requirements);

    lastStep = "Starting Django";
    await bootDjango(py);

    lastStep = "Rendering home page";
    setStatus("Rendering home page…", 95);
    const html = await renderPages(py);

    setStatus("Ready", 100);
    showFrame(html);
  } catch (err) {
    /* Drop the runtime so Retry starts from a clean Pyodide instance. */
    pyodideInstance = null;
    showError(lastStep, err.message, err.stack || String(err));
  }
}

function init() {
  const retry = ui.retry();
  if (retry) {
    retry.addEventListener("click", () => {
      retry.disabled = true;
      if (ui.error()) ui.error().hidden = true;
      runDjangoPreview().finally(() => {
        retry.disabled = false;
      });
    });
  }
  runDjangoPreview().catch((err) => {
    console.error("[preview] unexpected error", err);
  });
}

window.addEventListener("unhandledrejection", (event) => {
  console.error("[preview] unhandled rejection", event.reason);
  event.preventDefault();
});

document.addEventListener("DOMContentLoaded", init);