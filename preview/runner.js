/* CodeAIBC Studio: Pyodide Django preview runner.
 *
 * Exposes a single entry point, init(). The Pyodide runtime is initialised
 * once per page session and cached in a module-level promise, so repeated
 * calls reuse the same instance and never reinstall packages.
 */

const PYODIDE_VERSION = "0.26.4";
const PYODIDE_BASE = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
const DJANGO_SPEC = "Django==5.2.6";
const STEP_TIMEOUT_MS = 120000;

// Module-level cache: one bootstrap per page session.
let runtimePromise = null;

const $ = (id) => document.getElementById(id);

/* ---------- Status and UI helpers ---------- */

function status(message) {
  const el = $("status");
  if (el) el.textContent = message;
}

function statusText(message) {
  status(message);
}

function progress(visible) {
  const bar = $("progress");
  if (bar) bar.hidden = !visible;
}

function error(visible) {
  const panel = $("error");
  if (panel) panel.hidden = !visible;
}

function errorMessage(message) {
  const el = $("errorMessage");
  if (el) el.textContent = message;
}

function errorStep(step) {
  const el = $("errorStep");
  if (el) el.textContent = step;
}

function errorDetails(details) {
  const el = $("errorDetails");
  if (el) el.textContent = details || "";
}

function retry() {
  const btn = $("retry");
  if (btn) btn.disabled = false;
}

function frame() {
  return $("preview");
}

function setStatus(message, busy = true) {
  statusText(message);
  progress(busy);
}

function showError(step, message, details) {
  status("Preview unavailable");
  progress(false);
  errorStep(step);
  errorMessage(message);
  errorDetails(details);
  error(true);
  retry();
}

function showFrame(html) {
  const el = frame();
  if (!el) return;
  el.hidden = false;
  el.srcdoc = html;
}

function renderHtmlFrame(html) {
  showFrame(html);
  error(false);
  status("Ready");
  progress(false);
}

/* ---------- Network helpers ---------- */

function resolveUrl(path) {
  // Resolve relative to the page (index.html), never the domain root.
  return new URL(path, document.baseURI).toString();
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${ms / 1000}s`)),
      ms
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function fetchText(path) {
  const url = resolveUrl(path);
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(
      `Could not load ${path} (${url}). HTTP ${response.status}`
    );
  }
  return response.text();
}

/* ---------- Runtime bootstrap ---------- */

function injectLoaderScript() {
  return new Promise((resolve, reject) => {
    if (window.loadPyodide) {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = `${PYODIDE_BASE}pyodide.js`;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () =>
      reject(new Error(`Network error loading ${script.src}`));
    document.head.appendChild(script);
  });
}

function loadPyodideScript() {
  return withTimeout(injectLoaderScript(), STEP_TIMEOUT_MS, "Loading Pyodide");
}

function checkWebAssembly() {
  if (typeof WebAssembly === "undefined") {
    throw new Error(
      "This browser does not support WebAssembly, so the Python preview cannot run. Try a current version of Chrome, Firefox, Safari or Edge."
    );
  }
}

async function loadRuntime(onStatus) {
  checkWebAssembly();
  onStatus("Loading Python runtime…");
  await loadPyodideScript();
  return withTimeout(
    window.loadPyodide({ indexURL: PYODIDE_BASE }),
    STEP_TIMEOUT_MS,
    "Starting Pyodide"
  );
}

async function installMicropip(pyodide, onStatus) {
  onStatus("Preparing package installer…");
  await withTimeout(
    pyodide.loadPackage("micropip"),
    STEP_TIMEOUT_MS,
    "Loading micropip"
  );
}

async function installDjango(pyodide, onStatus) {
  onStatus("Installing Django…");
  // Fixed, static Python snippet: no string concatenation of user content.
  await withTimeout(
    pyodide.runPythonAsync(`
import micropip
await micropip.install("${DJANGO_SPEC}")
`),
    STEP_TIMEOUT_MS,
    "Installing Django"
  );
}

async function verifyDjango(pyodide) {
  // Confirm Django is importable before declaring the runtime ready.
  const version = await pyodide.runPythonAsync(`
import django
django.get_version()
`);
  if (!String(version).startsWith("5.2.6")) {
    throw new Error(
      `Expected Django 5.2.6 but found ${version} after installation.`
    );
  }
  return version;
}

/* Single-flight initialiser: concurrent and repeat calls share one promise. */
function getPyodideRuntime(onStatus = () => {}) {
  if (runtimePromise) return runtimePromise;

  runtimePromise = (async () => {
    let step = "loading the Python runtime";
    try {
      const pyodide = await loadRuntime(onStatus);
      step = "loading micropip";
      await installMicropip(pyodide, onStatus);
      step = "installing Django";
      await installDjango(pyodide, onStatus);
      step = "verifying Django";
      await verifyDjango(pyodide);
      onStatus("Ready");
      return pyodide;
    } catch (err) {
      runtimePromise = null; // allow Retry to start a fresh attempt
      err.step = step;
      throw err;
    }
  })();

  return runtimePromise;
}

function resetRuntime() {
  runtimePromise = null;
}

/* ---------- Project loading and rendering ---------- */

function parseRequirements(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

async function installOne(pyodide, spec) {
  await withTimeout(
    pyodide.runPythonAsync(`
import micropip
await micropip.install("${spec}")
`),
    STEP_TIMEOUT_MS,
    `Installing ${spec}`
  );
}

async function installDependencies(pyodide, specs, onStatus) {
  for (const spec of specs) {
    onStatus(`Installing ${spec}…`);
    await installOne(pyodide, spec);
  }
}

async function writeProject(pyodide, files) {
  for (const [path, content] of Object.entries(files)) {
    const parts = path.split("/");
    let dir = "/home/pyodide";
    for (const part of parts.slice(0, -1)) {
      dir = `${dir}/${part}`;
      pyodide.FS.mkdirTree(dir);
    }
    pyodide.FS.writeFile(`/home/pyodide/${path}`, content);
  }
}

async function loadBootstrap(pyodide) {
  const code = await fetchText("preview/pyodide_bootstrap.py");
  pyodide.FS.writeFile("/home/pyodide/pyodide_bootstrap.py", code);
  return pyodide;
}

async function bootDjango(pyodide) {
  setStatus("Starting Django…");
  await withTimeout(
    pyodide.runPythonAsync(`
import sys
sys.path.insert(0, "/home/pyodide")
from pyodide_bootstrap import prepare
prepare()
`),
    STEP_TIMEOUT_MS,
    "Starting Django"
  );
}

async function renderPath(pyodide, path) {
  const result = await pyodide.runPythonAsync(`
from pyodide_bootstrap import render_path
render_path(${JSON.stringify(path)})
`);
  return String(result);
}

async function renderPages(pyodide, paths) {
  for (const path of paths) {
    setStatus(`Rendering ${path}…`);
    const html = await renderPath(pyodide, path);
    showFrame(html);
  }
}

async function runDjangoPreview(files, specs, paths) {
  let step = "loading the Python runtime";
  try {
    const pyodide = await getPyodideRuntime((msg) => setStatus(msg));
    step = "loading the project files";
    setStatus("Loading project files…");
    await writeProject(pyodide, files);
    await loadBootstrap(pyodide);
    step = "installing project dependencies";
    await installDependencies(pyodide, specs, (msg) => setStatus(msg));
    step = "starting Django";
    await bootDjango(pyodide);
    step = "rendering pages";
    await renderPages(pyodide, paths);
    error(false);
    status("Ready");
    progress(false);
  } catch (err) {
    showError(
      err.step || step,
      err.message || "Unknown error",
      err.stack || String(err)
    );
  }
}

/* ---------- Entry point ---------- */

async function init() {
  const btn = $("retry");
  if (btn) {
    btn.addEventListener("click", () => {
      btn.disabled = true;
      resetRuntime();
      init();
    });
  }

  let specs = [];
  let files = {};
  try {
    const reqText = await fetchText("requirements.txt").catch(() => "");
    specs = parseRequirements(reqText);
    if (!specs.includes(DJANGO_SPEC)) specs.unshift(DJANGO_SPEC);
    files = await loadProjectFiles();
    const paths = ["/"];
    await runDjangoPreview(files, specs, paths);
  } catch (err) {
    showError("reading the project", err.message, err.stack || String(err));
  }
}

async function loadProjectFiles() {
  // Preview only needs the Django-side project files, read relative to index.html.
  const list = [
    "config/settings.py",
    "config/urls.py",
    "manage.py",
  ];
  const files = {};
  for (const path of list) {
    try {
      files[path] = await fetchText(path);
    } catch {
      // Optional file: skip if absent rather than failing the whole preview.
    }
  }
  return files;
}

// Exported entry point: runner.js is loaded as a classic script from index.html.
window.codeAibcPreview = { init, getPyodideRuntime };
init();