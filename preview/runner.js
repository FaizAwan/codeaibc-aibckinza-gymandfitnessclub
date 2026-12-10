// preview/runner.js
// Installs Django in the browser (Pyodide), prepares the project and renders pages.
// Public entry: runDjangoPreview(). Keep the function names and element ids stable.

const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js";
const MICROPIP_NAME = "micropip";
const REQUIREMENTS_PATH = "requirements.txt";
const FETCH_TIMEOUT_MS = 20000;
const INSTALL_TIMEOUT_MS = 90000;
const MAX_ATTEMPTS = 2;

// Packages that cannot run inside WebAssembly. They are skipped, not fatal.
const SKIP_IN_PREVIEW = new Set(["psycopg2", "psycopg2-binary", "mysqlclient", "pillow", "stripe", "boto3"]);

// Pages rendered by the preview (path -> label).
const PAGE_LIST = {
  "/": "Home",
  "/features/": "Features",
  "/pricing/": "Pricing",
  "/services/": "Services",
  "/about/": "About",
  "/contact/": "Contact",
  "/accounts/login/": "Login",
};

const el = {
  status: () => document.getElementById("preview-status"),
  statusText: () => document.getElementById("preview-status-text"),
  progress: () => document.getElementById("preview-progress"),
  error: () => document.getElementById("preview-error"),
  errorMessage: () => document.getElementById("preview-error-message"),
  errorStep: () => document.getElementById("preview-error-step"),
  errorDetails: () => document.getElementById("preview-error-details"),
  retry: () => document.getElementById("preview-retry"),
  frame: () => document.getElementById("preview"),
};

let pyodideInstance = null;

/** Updates the loader text and progress bar. */
function setStatus(text, percent) {
  const statusText = el.statusText();
  if (statusText) statusText.textContent = text;
  const progress = el.progress();
  if (progress && typeof percent === "number") {
    progress.value = Math.max(0, Math.min(100, percent));
  }
  const status = el.status();
  if (status) status.hidden = false;
}

/** Shows the error panel with a plain-language message and the failing step. */
function showError(step, message, technical) {
  const status = el.status();
  if (status) status.hidden = true;
  const frame = el.frame();
  if (frame) frame.hidden = true;

  const errorBox = el.error();
  if (errorBox) errorBox.hidden = false;
  const msg = el.errorMessage();
  if (msg) msg.textContent = message;
  const stepEl = el.errorStep();
  if (stepEl) stepEl.textContent = step;
  const details = el.errorDetails();
  if (details) details.textContent = technical || "No additional details.";
}

/** Shows the rendered page in the iframe with a fade-in. */
function showFrame(html) {
  const status = el.status();
  if (status) status.hidden = true;
  const errorBox = el.error();
  if (errorBox) errorBox.hidden = true;

  const frame = el.frame();
  if (!frame) return;
  frame.hidden = false;
  frame.classList.remove("is-visible");
  frame.srcdoc = html;
  // Trigger the CSS transition after the frame has been updated.
  requestAnimationFrame(() => frame.classList.add("is-visible"));
}

/**
 * Fetches a project file relative to the current page.
 * Relative URLs keep working when the site is published in a sub-folder.
 */
async function fetchText(relativePath) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(relativePath, { signal: controller.signal, cache: "no-store" });
    if (!response.ok) {
      throw new Error(`Could not load "${relativePath}" (HTTP ${response.status}).`);
    }
    return await response.text();
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error(`Timed out loading "${relativePath}".`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Rejects a promise after `ms` milliseconds. */
function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s.`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Loads the Pyodide runtime lazily (only when the preview is opened). */
async function loadRuntime() {
  if (pyodideInstance) return pyodideInstance;
  if (typeof loadPyodide !== "function") {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = PYODIDE_URL;
      script.async = true;
      script.onload = resolve;
      script.onerror = () => reject(new Error("Could not download the Python runtime (Pyodide)."));
      document.head.appendChild(script);
    });
  }
  pyodideInstance = await loadPyodide();
  return pyodideInstance;
}

/**
 * Parses requirements.txt into a clean, validated package list.
 * Ignores comments, blank lines and options; strips version pins for micropip.
 */
function parseRequirements(text) {
  const packages = [];
  const seen = new Set();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split("#")[0].trim();
    if (!line || line.startsWith("-")) continue;
    const match = line.match(/^([A-Za-z0-9_.\-]+)\s*(==\s*([A-Za-z0-9_.+\-]+))?/);
    if (!match) {
      throw new Error(`Unrecognised line in requirements.txt: "${line}".`);
    }
    const name = match[1].toLowerCase();
    if (seen.has(name)) continue;
    seen.add(name);
    packages.push({
      name,
      spec: match[3] ? `${name}==${match[3]}` : name,
      skipped: SKIP_IN_PREVIEW.has(name),
    });
  }
  return packages;
}

/** Installs one package with retries and a timeout. */
async function installOne(py, pkg) {
  let lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      await withTimeout(
        py.runPythonAsync(`
import micropip
await micropip.install(${JSON.stringify(pkg.spec)})
`),
        INSTALL_TIMEOUT_MS,
        `Installing ${pkg.name}`
      );
      return;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

/**
 * Installs every package sequentially. Skipped packages are reported but do not stop the run.
 * Returns the list of skipped package names.
 */
async function installDependencies(py, packages) {
  const skipped = [];
  for (let i = 0; i < packages.length; i++) {
    const pkg = packages[i];
    const percent = 10 + Math.round((i / packages.length) * 50);
    if (pkg.skipped) {
      skipped.push(pkg.name);
      continue;
    }
    setStatus(`Installing ${pkg.name}…`, percent);
    try {
      await installOne(py, pkg);
    } catch (err) {
      const failure = new Error(
        `Package "${pkg.name}" failed to install after ${MAX_ATTEMPTS} attempts. ${err.message}`
      );
      failure.step = `Installing ${pkg.name}`;
      throw failure;
    }
  }
  return skipped;
}

/** Writes every project file into the in-browser file system. */
async function writeProject(py, files) {
  for (const file of files) {
    const content = await fetchText(file);
    const dir = file.split("/").slice(0, -1).join("/");
    py.FS.mkdirTree(`/home/pyodide/project/${dir}`.replace(/\/+$/, ""));
    py.FS.writeFile(`/home/pyodide/project/${file}`, content);
  }
}

/** Renders every page in PAGE_LIST into the cache for quick navigation. */
async function renderPages(py) {
  const cache = {};
  for (const path of Object.keys(PAGE_LIST)) {
    cache[path] = await renderPath(py, path);
  }
  return cache;
}

/** Renders one path through Django and returns the HTML string. */
async function renderPath(py, path) {
  const render = py.globals.get("render_path");
  return render(path);
}

/** Boots Django: installs packages, confirms the import, then prepares the project. */
async function bootDjango(py, packages) {
  setStatus("Installing Django and dependencies…", 10);
  const skipped = await installDependencies(py, packages);
  if (skipped.length) {
    console.info("Skipped in preview:", skipped.join(", "));
  }
  setStatus("Checking Django…", 65);
  await py.runPythonAsync("import django");
  setStatus("Preparing the project…", 75);
  const prepare = py.globals.get("prepare");
  await prepare();
}

/** Main entry point: called by index.html on load. */
export async function runDjangoPreview() {
  let step = "Loading Python runtime";
  try {
    setStatus("Loading Python runtime…", 2);
    const py = await withTimeout(loadRuntime(), INSTALL_TIMEOUT_MS, "Loading the Python runtime");

    step = "Installing micropip";
    await withTimeout(py.loadPackage(MICROPIP_NAME), INSTALL_TIMEOUT_MS, "Installing micropip");

    step = "Reading requirements.txt";
    setStatus("Reading requirements.txt…", 6);
    const requirementsText = await fetchText(REQUIREMENTS_PATH);
    const packages = parseRequirements(requirementsText);

    step = "Copying project files";
    setStatus("Copying project files…", 8);
    const files = [
      "manage.py",
      "config/settings.py",
      "config/urls.py",
      "config/wsgi.py",
      "preview/__init__.py",
      "preview/pyodide_bootstrap.py",
      "preview/preview_settings.py",
    ];
    await writeProject(py, files);

    step = "Installing dependencies";
    await bootDjango(py, packages);

    step = "Rendering pages";
    setStatus("Rendering pages…", 90);
    const cache = await renderPages(py);

    setStatus("Ready", 100);
    showFrame(cache["/"]);
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    const failingStep = (err && err.step) || step;
    console.error(`Preview failed at step: ${failingStep}`, err);
    showError(
      failingStep,
      `The preview could not start. ${message}`,
      err && err.stack ? err.stack : message
    );
  }
}

// Run on load and wire the Retry button.
document.addEventListener("DOMContentLoaded", () => {
  const retry = el.retry();
  if (retry) {
    retry.addEventListener("click", () => {
      const errorBox = el.error();
      if (errorBox) errorBox.hidden = true;
      runDjangoPreview();
    });
  }
  runDjangoPreview();
});