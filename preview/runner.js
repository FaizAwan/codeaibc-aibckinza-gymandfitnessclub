// Entry point for the in-browser Django preview.
// Flow: load Pyodide (lazy) -> install packages from requirements.txt ->
// verify import django -> prepare project -> render pages in the iframe.

const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.mjs";
const REQUIREMENTS_URL = "requirements.txt";
const BOOTSTRAP_URL = "preview/pyodide_bootstrap.py";
const INSTALL_ATTEMPTS = 2;
const INSTALL_TIMEOUT_MS = 90000;
const PAGE_LIST = ["/", "/features/", "/pricing/", "/services/", "/about/", "/contact/", "/accounts/login/"];

const el = {
  status: document.getElementById("preview-status"),
  statusText: document.getElementById("preview-status-text"),
  progress: document.getElementById("preview-progress"),
  error: document.getElementById("preview-error"),
  errorMessage: document.getElementById("preview-error-message"),
  errorStep: document.getElementById("preview-error-step"),
  errorDetails: document.getElementById("preview-error-details"),
  retry: document.getElementById("preview-retry"),
  frameWrap: document.getElementById("preview"),
};

let pyodide = null;
let runId = 0;

function setStatus(text, percent) {
  el.error.hidden = true;
  el.status.hidden = false;
  el.frameWrap.hidden = true;
  el.statusText.textContent = text;
  if (typeof percent === "number") el.progress.value = percent;
}

function showError(step, message, details) {
  el.status.hidden = true;
  el.frameWrap.hidden = true;
  el.error.hidden = false;
  el.errorStep.textContent = "Failed at: " + step;
  el.errorMessage.textContent = message;
  el.errorDetails.textContent = details || "No further details.";
  el.retry.disabled = false;
  el.retry.removeAttribute("aria-busy");
  el.retry.focus();
}

function showFrame(html) {
  el.status.hidden = true;
  el.error.hidden = true;
  el.frameWrap.hidden = false;
  el.frameWrap.innerHTML = "";
  const frame = document.createElement("iframe");
  frame.title = "Django preview";
  frame.setAttribute("sandbox", "allow-same-origin allow-scripts allow-forms");
  frame.srcdoc = html;
  el.frameWrap.appendChild(frame);
}

async function fetchText(url) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error("Could not load " + url + " (HTTP " + res.status + ")");
  return res.text();
}

async function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(label + " timed out after " + ms / 1000 + "s")), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function loadRuntime() {
  if (pyodide) return pyodide;
  const { loadPyodide } = await import(PYODIDE_URL);
  pyodide = await loadPyodide();
  return pyodide;
}

function parseRequirements(text) {
  return text
    .split("\n")
    .map((line) => line.split("#")[0].trim())
    .filter((line) => line.length > 0 && !line.startsWith("-"));
}

// Packages that do not run in WebAssembly and are skipped, not failed.
const SKIP_IN_PREVIEW = new Set(["psycopg2-binary", "mysqlclient", "pillow", "stripe"]);
const OPTIONAL = new Set(["python-dotenv"]);

async function installOne(py, spec, attempt = 1) {
  const name = spec.split(/[=<>!~ ]/)[0].toLowerCase();
  try {
    await withTimeout(
      py.runPythonAsync(
        "import micropip\nawait micropip.install(" + JSON.stringify(spec) + ")"
      ),
      INSTALL_TIMEOUT_MS,
      "Installing " + name
    );
  } catch (err) {
    if (attempt < INSTALL_ATTEMPTS) return installOne(py, spec, attempt + 1);
    throw Object.assign(new Error(err.message), { packageName: name });
  }
}

async function installDependencies(py, packages) {
  const skipped = [];
  for (let i = 0; i < packages.length; i++) {
    const spec = packages[i];
    const name = spec.split(/[=<>!~ ]/)[0].toLowerCase();
    if (SKIP_IN_PREVIEW.has(name)) {
      skipped.push(name);
      continue;
    }
    setStatus("Installing " + name + " (" + (i + 1) + " of " + packages.length + ")…",
      10 + Math.round((i / packages.length) * 60));
    try {
      await installOne(py, spec);
    } catch (err) {
      if (OPTIONAL.has(name)) {
        skipped.push(name);
        continue;
      }
      throw Object.assign(err, { step: "Installing " + name });
    }
  }
  return skipped;
}

async function writeProject(py) {
  // Mirror the project files into Pyodide's virtual filesystem.
  const files = [
    "manage.py", "config/__init__.py", "config/settings.py", "config/urls.py", "config/wsgi.py",
    "accounts/__init__.py", "accounts/admin.py", "accounts/apps.py", "accounts/forms.py",
    "accounts/models.py", "accounts/permissions.py", "accounts/security.py", "accounts/tests.py",
    "accounts/urls.py", "accounts/views.py", "accounts/migrations/__init__.py",
    "tenants/__init__.py", "tenants/admin.py", "tenants/apps.py", "tenants/context_processors.py",
    "tenants/gateways.py", "tenants/middleware.py", "tenants/models.py", "tenants/scoping.py",
    "tenants/services.py", "tenants/uploads.py", "tenants/urls.py", "tenants/views.py",
    "tenants/migrations/__init__.py",
    "website/__init__.py", "website/apps.py", "website/models.py", "website/sitemaps.py",
    "website/urls.py", "website/views.py",
    "gym/__init__.py", "gym/apps.py", "gym/urls.py",
    "superadmin/__init__.py", "superadmin/apps.py", "superadmin/urls.py",
    "preview/__init__.py", "preview/pyodide_bootstrap.py", "preview/preview_settings.py",
    "requirements.txt",
  ];
  py.FS.mkdirTree("/home/pyodide/project");
  for (const path of files) {
    const dir = path.split("/").slice(0, -1).join("/");
    if (dir) py.FS.mkdirTree("/home/pyodide/project/" + dir);
    try {
      const text = await fetchText(path);
      py.FS.writeFile("/home/pyodide/project/" + path, text);
    } catch (err) {
      // Optional files (e.g. __init__.py stubs) may be absent: skip them.
      if (path.endsWith("__init__.py")) continue;
      throw err;
    }
  }
}

async function renderPages(py) {
  const bootstrap = await fetchText(BOOTSTRAP_URL);
  py.FS.writeFile("/home/pyodide/project/preview/pyodide_bootstrap.py", bootstrap);
  const home = await renderPath(py, "/");
  if (home.status >= 500) throw new Error("Home page returned HTTP " + home.status);
  return home.html;
}

async function renderPath(py, path) {
  const result = await py.runPythonAsync(
    "import sys, json\n" +
    "sys.path.insert(0, '/home/pyodide/project')\n" +
    "from preview.pyodide_bootstrap import render_path\n" +
    "status, html = render_path(" + JSON.stringify(path) + ")\n" +
    "json.dumps({'status': status, 'html': html})"
  );
  return JSON.parse(result);
}

async function bootDjango(py, packages) {
  const skipped = await installDependencies(py, packages);
  setStatus("Verifying Django import…", 75);
  await py.runPythonAsync("import django\nprint(django.get_version())");

  setStatus("Preparing project and database…", 85);
  const bootstrap = await fetchText(BOOTSTRAP_URL);
  py.FS.writeFile("/home/pyodide/project/preview/pyodide_bootstrap.py", bootstrap);
  await py.runPythonAsync(
    "import sys\n" +
    "sys.path.insert(0, '/home/pyodide/project')\n" +
    "from preview.pyodide_bootstrap import prepare\n" +
    "prepare()"
  );
  return skipped;
}

async function runDjangoPreview() {
  const id = ++runId;
  let step = "Loading Python runtime";
  setStatus("Loading Python runtime…", 2);
  try {
    const py = await withTimeout(loadRuntime(), INSTALL_TIMEOUT_MS, "Loading Python runtime");
    if (id !== runId) return;

    step = "Reading requirements.txt";
    setStatus("Reading requirements…", 6);
    const requirements = parseRequirements(await fetchText(REQUIREMENTS_URL));
    if (requirements.length === 0) throw new Error("requirements.txt has no packages to install.");

    step = "Installing Django and dependencies";
    setStatus("Installing Django and dependencies…", 10);
    await py.loadPackage("micropip");
    await writeProject(py);
    if (id !== runId) return;

    step = "Starting Django";
    const skipped = await bootDjango(py, requirements);
    if (id !== runId) return;

    step = "Rendering home page";
    setStatus("Rendering preview…", 95);
    const home = await renderPath(py, "/");
    if (home.status >= 500) throw new Error("Home page returned HTTP " + home.status);
    if (skipped.length) console.info("Preview skipped packages:", skipped.join(", "));
    setStatus("Ready", 100);
    showFrame(home.html);
  } catch (err) {
    if (id !== runId) return;
    console.error("Preview failed at step:", step, err);
    const name = err.packageName ? " (package: " + err.packageName + ")" : "";
    showError(
      step,
      "We could not prepare the Django preview" + name + ". Check your connection and try again.",
      String(err && err.stack ? err.stack : err)
    );
  }
}

el.retry.addEventListener("click", async () => {
  el.retry.disabled = true;
  el.retry.setAttribute("aria-busy", "true");
  pyodide = null;
  await runDjangoPreview();
});

// Lazy start: defer until the browser is idle so the host shell paints first.
if ("requestIdleCallback" in window) {
  requestIdleCallback(() => runDjangoPreview());
} else {
  setTimeout(runDjangoPreview, 0);
}

export { runDjangoPreview, PAGE_LIST };