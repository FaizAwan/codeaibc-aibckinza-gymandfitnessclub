/*
 * CodeAIBC preview runner.
 * Loads Pyodide, installs Django from requirements.txt, copies the project
 * files into the Pyodide file system and renders pages inside #preview.
 *
 * All request URLs are resolved against document.baseURI, so the preview
 * works from any sub-folder. Never use absolute "/" paths in this file.
 */

const PYODIDE_VERSION = "0.26.4";
const PYODIDE_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
const PROJECT_ROOT = "/home/pyodide/project";
const FETCH_TIMEOUT_MS = 15000;
const INSTALL_TIMEOUT_MS = 60000;
const MAX_FETCH_ATTEMPTS = 2;
const PAGE_LIST = [
  "/",
  "/features/",
  "/pricing/",
  "/services/",
  "/about/",
  "/contact/",
  "/login/",
];

// Files the preview cannot run without. Any other manifest entry that is
// missing is logged as a warning and skipped.
const REQUIRED_FILES = [
  "manage.py",
  "config/settings.py",
  "config/urls.py",
  "requirements.txt",
  "preview/pyodide_bootstrap.py",
  "preview/preview_settings.py",
];

// Manifest of project files copied into Pyodide. Paths are relative to the
// project root. Missing optional files are skipped with a warning.
const PROJECT_FILES = [
  "manage.py",
  "requirements.txt",
  ".env.example",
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
  "accounts/tests.py",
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
  "superadmin/urls.py",
  "preview/__init__.py",
  "preview/pyodide_bootstrap.py",
  "preview/preview_settings.py",
  "templates/base.html",
  "templates/robots.txt",
  "templates/accounts/login.html",
  "templates/tenants/billing.html",
  "templates/website/home.html",
  "templates/website/about.html",
  "templates/website/contact.html",
  "templates/website/features.html",
  "templates/website/pricing.html",
  "templates/website/services.html",
];

let pyodideInstance = null;
let currentRunId = 0;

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
  frame: () => $("preview-frame"),
};

function setStatus(text, percent) {
  const statusEl = ui.status();
  const textEl = ui.statusText();
  const barEl = ui.progress();
  if (statusEl) statusEl.hidden = false;
  if (textEl) textEl.textContent = text;
  if (barEl && typeof percent === "number") {
    barEl.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  }
  console.info(`[preview] ${text}`);
}

function showError(step, message, details) {
  const errorEl = ui.error();
  const statusEl = ui.status();
  const frameEl = ui.frame();
  if (statusEl) statusEl.hidden = true;
  if (frameEl) frameEl.hidden = true;
  if (errorEl) errorEl.hidden = false;
  if (ui.errorStep()) ui.errorStep().textContent = `Failed at: ${step}`;
  if (ui.errorMessage()) ui.errorMessage().textContent = message;
  if (ui.errorDetails()) ui.errorDetails().textContent = details || "";
  console.error(`[preview] ${step}: ${message}`, details || "");
}

function showFrame() {
  const errorEl = ui.error();
  const statusEl = ui.status();
  const frameEl = ui.frame();
  if (errorEl) errorEl.hidden = true;
  if (statusEl) statusEl.hidden = true;
  if (frameEl) {
    frameEl.hidden = false;
    frameEl.classList.add("is-visible");
  }
}

function renderHtmlFrame(html) {
  const frameEl = ui.frame();
  if (!frameEl) return;
  frameEl.srcdoc = html;
}

/* ---------- Network helpers ---------- */

function resolveUrl(path) {
  // Build every URL from the page's base so the preview works in any folder.
  return new URL(path, document.baseURI).toString();
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Timed out after ${ms} ms: ${label}`)),
      ms
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function fetchText(path) {
  const url = resolveUrl(path);
  let lastError = null;

  for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt += 1) {
    try {
      const response = await withTimeout(
        fetch(url, { cache: "no-cache", credentials: "same-origin" }),
        FETCH_TIMEOUT_MS,
        url
      );
      if (!response.ok) {
        const message = `HTTP ${response.status} ${response.statusText} for ${url}`;
        console.warn(`[preview] fetch failed: ${message}`);
        const err = new Error(message);
        err.status = response.status;
        err.url = url;
        throw err;
      }
      return await response.text();
    } catch (err) {
      lastError = err;
      // A 4xx/5xx answer will not change on retry; only network errors retry.
      if (err.status) break;
      console.warn(
        `[preview] attempt ${attempt} failed for ${url}: ${err.message}`
      );
    }
  }

  const failure = new Error(
    `Could not load ${path}. ${lastError ? lastError.message : "Unknown error"}`
  );
  failure.url = url;
  failure.status = lastError && lastError.status;
  throw failure;
}

/* ---------- Pyodide and packages ---------- */

async function loadRuntime() {
  if (pyodideInstance) return pyodideInstance;
  setStatus("Loading Python runtime…", 10);
  if (typeof loadPyodide !== "function") {
    throw new Error("Pyodide loader script did not load. Check your connection.");
  }
  pyodideInstance = await withTimeout(
    loadPyodide({ indexURL: PYODIDE_URL }),
    INSTALL_TIMEOUT_MS,
    "loadPyodide"
  );
  return pyodideInstance;
}

function parseRequirements(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, "").trim())
    .filter((line) => line.length > 0 && !line.startsWith("-"));
}

async function installOne(py, spec, index, total) {
  const name = spec.split(/[<>=!~\[]/)[0].trim();
  setStatus(`Installing ${name} (${index + 1}/${total})…`, 15 + (index / total) * 40);

  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await withTimeout(
        py.loadPackage("micropip").then(() => py.pyimport("micropip").install(spec)),
        INSTALL_TIMEOUT_MS,
        spec
      );
      return { name, ok: true };
    } catch (err) {
      lastError = err;
      console.warn(`[preview] install ${spec} attempt ${attempt} failed`, err);
    }
  }
  return { name, ok: false, error: lastError };
}

async function installDependencies(py, requirementsText) {
  const specs = parseRequirements(requirementsText);
  const failures = [];
  for (let i = 0; i < specs.length; i += 1) {
    const result = await installOne(py, specs[i], i, specs.length);
    if (!result.ok) {
      failures.push(result);
    }
  }
  if (failures.length) {
    const first = failures[0];
    const message = `Package "${first.name}" failed to install. ${
      first.error ? first.error.message : ""
    }`;
    throw new Error(message);
  }
  // Confirm Django is importable before continuing.
  py.runPython("import django");
}

/* ---------- Project files ---------- */

async function writeProject(py) {
  const results = await Promise.all(
    PROJECT_FILES.map(async (path) => {
      try {
        const text = await fetchText(path);
        return { path, text, ok: true };
      } catch (err) {
        return { path, ok: false, error: err };
      }
    })
  );

  const missingRequired = [];
  for (const result of results) {
    const target = `${PROJECT_ROOT}/${result.path}`;
    if (!result.ok) {
      if (REQUIRED_FILES.includes(result.path)) {
        missingRequired.push(result);
      } else {
        console.warn(`[preview] skipped optional file ${result.path}`, result.error);
      }
      continue;
    }
    const dir = target.substring(0, target.lastIndexOf("/"));
    py.FS.mkdirTree(dir);
    py.FS.writeFile(target, result.text);
  }

  if (missingRequired.length) {
    const first = missingRequired[0];
    const err = new Error(
      `Required file "${first.path}" could not be loaded. ${first.error.message}`
    );
    err.path = first.path;
    err.url = first.error.url;
    throw err;
  }

  py.FS.mkdirTree(`${PROJECT_ROOT}/templates`);
  py.runPython(`import sys\nif "${PROJECT_ROOT}" not in sys.path:\n    sys.path.insert(0, "${PROJECT_ROOT}")`);
}

async function loadBootstrap(py) {
  const path = `${PROJECT_ROOT}/preview/pyodide_bootstrap.py`;
  const source = py.FS.readFile(path, { encoding: "utf8" });
  py.runPython(source);
  // Verify the bootstrap defined the functions the runner depends on.
  if (!py.globals.has("prepare")) {
    throw new Error('Bootstrap is missing function "prepare" (preview/pyodide_bootstrap.py).');
  }
  if (!py.globals.has("render_path")) {
    throw new Error('Bootstrap is missing function "render_path" (preview/pyodide_bootstrap.py).');
  }
}

/* ---------- Django boot and render ---------- */

async function bootDjango(py) {
  setStatus("Preparing Django and migrations…", 80);
  const prepare = py.globals.get("prepare");
  await prepare();
}

async function renderPath(py, path) {
  const render = py.globals.get("render_path");
  const html = await render(path);
  return html;
}

async function renderPages(py) {
  const rendered = {};
  const failed = [];
  for (const route of PAGE_LIST) {
    try {
      rendered[route] = await renderPath(py, route);
    } catch (err) {
      failed.push(route);
      console.error(`[preview] route "${route}" failed to render`, err);
    }
  }
  if (rendered["/"]) {
    renderHtmlFrame(rendered["/"]);
  }
  if (failed.length) {
    console.warn(`[preview] routes that failed: ${failed.join(", ")}`);
  }
  return { rendered, failed };
}

/* ---------- Orchestration ---------- */

async function runDjangoPreview(runId) {
  let step = "Loading Python runtime";
  try {
    setStatus("Starting preview…", 5);
    const py = await loadRuntime();
    if (runId !== currentRunId) return;

    step = "Reading requirements.txt";
    setStatus("Reading requirements.txt…", 20);
    const requirements = await fetchText("requirements.txt");
    if (runId !== currentRunId) return;

    step = "Installing Django and dependencies";
    await installDependencies(py, requirements);
    if (runId !== currentRunId) return;

    step = "Copying project files";
    setStatus("Copying project files…", 65);
    await writeProject(py);
    if (runId !== currentRunId) return;

    step = "Loading bootstrap";
    await loadBootstrap(py);
    if (runId !== currentRunId) return;

    step = "Running migrations";
    await bootDjango(py);
    if (runId !== currentRunId) return;

    step = "Rendering home page";
    setStatus("Rendering pages…", 92);
    const { rendered } = await renderPages(py);
    if (runId !== currentRunId) return;
    if (!rendered["/"]) {
      throw new Error('The home page "/" did not render.');
    }

    setStatus("Preview ready", 100);
    showFrame();
  } catch (err) {
    // Reset Pyodide so Retry starts from a clean runtime.
    pyodideInstance = null;
    const details = [
      err && err.message ? err.message : String(err),
      err && err.url ? `URL: ${err.url}` : null,
      err && err.status ? `HTTP status: ${err.status}` : null,
      err && err.stack ? err.stack : null,
    ]
      .filter(Boolean)
      .join("\n");

    let message = err && err.message ? err.message : "Unknown error";
    if (err && err.url && /Failed to fetch|NetworkError/i.test(message)) {
      message =
        `The browser could not load ${err.url}. Check that the file exists and ` +
        "that no browser extension is blocking the request, then press Retry.";
    }
    showError(step, message, details);
  }
}

function init() {
  const retryBtn = ui.retry();
  if (retryBtn) {
    retryBtn.addEventListener("click", () => {
      currentRunId += 1;
      pyodideInstance = null;
      const errorEl = ui.error();
      if (errorEl) errorEl.hidden = true;
      runDjangoPreview(currentRunId);
    });
  }
  currentRunId += 1;
  runDjangoPreview(currentRunId);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}