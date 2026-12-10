/*
 * CodeAIBC Studio - Django-in-browser preview bootstrap.
 *
 * Public API: window.codeAibcPreview.init()
 * Nothing runs on load. The preview area calls init() when it becomes visible.
 */
(function () {
  "use strict";

  // ---- Pinned runtime configuration -------------------------------------
  const PYODIDE_VERSION = "0.26.4";
  const PYODIDE_BASE = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/";
  const DJANGO_SPEC = "Django==5.2.6";
  const DJANGO_VERSION = "5.2.6";
  const SETTINGS_MODULE = "preview_settings";
  const STEP_TIMEOUT_MS = 120000;
  const SEMVER = /^\d+\.\d+\.\d+$/;

  // ---- Fixed Python snippets (never built from strings) ------------------
  const PY_INSTALL_MICROPIP = "import micropip\nawait micropip.install('micropip')";
  const PY_INSTALL_DJANGO = "import micropip\nawait micropip.install(spec)";
  const PY_GET_DJANGO_VERSION =
    "import django\nimport os\n" +
    "os.environ.setdefault('DJANGO_SETTINGS_MODULE', settings_module)\n" +
    "django.get_version()";

  // ---- Small DOM helpers ---------------------------------------------------
  function $(id) {
    return document.getElementById(id);
  }

  function setStatus(message) {
    const status = $("status");
    if (status) status.textContent = message;
  }

  function setProgress(visible) {
    const bar = $("progress");
    if (bar) bar.hidden = !visible;
  }

  function setBusy(busy) {
    const retry = $("retry");
    if (retry) {
      retry.setAttribute("aria-busy", busy ? "true" : "false");
      retry.disabled = busy;
    }
  }

  function setReady(ready) {
    const status = $("status");
    if (status) status.classList.toggle("is-ready", ready);
  }

  function showFrame(html) {
    const preview = $("preview");
    if (preview) preview.innerHTML = html;
  }

  function showError(step, message) {
    const panel = $("error");
    if (!panel) return;
    panel.hidden = false;
    panel.querySelector(".error-step").textContent = step;
    panel.querySelector(".error-message").textContent = message;
    setProgress(false);
    setBusy(false);
    setReady(false);
    setStatus("Preview failed");
  }

  function hideError() {
    const panel = $("error");
    if (panel) panel.hidden = true;
  }

  // ---- URL and fetch helpers -------------------------------------------
  // Paths resolve relative to the running page, never the domain root.
  function resolveUrl(path) {
    return new URL(path, document.baseURI).href;
  }

  function withTimeout(promise, label) {
    let timer;
    const timeout = new Promise(function (_, reject) {
      timer = setTimeout(function () {
        reject(new Error(label + " timed out. Check your connection and retry."));
      }, STEP_TIMEOUT_MS);
    });
    return Promise.race([promise, timeout]).finally(function () {
      clearTimeout(timer);
    });
  }

  async function fetchText(path, optional) {
    const url = resolveUrl(path);
    const response = await fetch(url, { cache: "no-cache" });
    if (response.status === 404 && optional) return null;
    if (!response.ok) {
      throw new Error("Could not load " + path + " (" + url + "). HTTP " + response.status);
    }
    return response.text();
  }

  // ---- Runtime loading -------------------------------------------------
  function assertPinnedCdn() {
    if (!SEMVER.test(PYODIDE_VERSION)) {
      throw new Error("Pyodide version is not a pinned semver: " + PYODIDE_VERSION);
    }
    if (PYODIDE_BASE.indexOf("/v" + PYODIDE_VERSION + "/") === -1) {
      throw new Error("Pyodide base URL does not match version " + PYODIDE_VERSION + ".");
    }
  }

  function checkWebAssembly() {
    return typeof WebAssembly === "object" && typeof WebAssembly.instantiate === "function";
  }

  function loadPyodideScript() {
    return new Promise(function (resolve, reject) {
      if (window.loadPyodide) return resolve();
      const script = document.createElement("script");
      script.src = PYODIDE_BASE + "pyodide.js";
      script.onload = resolve;
      script.onerror = function () {
        reject(new Error("Could not download the Python runtime from the CDN."));
      };
      document.head.appendChild(script);
    });
  }

  async function loadRuntime() {
    await withTimeout(loadPyodideScript(), "Loading the Python runtime");
    return withTimeout(window.loadPyodide({ indexURL: PYODIDE_BASE }), "Starting the Python runtime");
  }

  async function installMicropip(pyodide) {
    await withTimeout(pyodide.loadPackage("micropip"), "Loading micropip");
    await withTimeout(pyodide.runPythonAsync(PY_INSTALL_MICROPIP), "Installing micropip");
  }

  async function installDjango(pyodide) {
    pyodide.globals.set("spec", DJANGO_SPEC);
    await withTimeout(pyodide.runPythonAsync(PY_INSTALL_DJANGO), "Installing Django");
  }

  async function verifyDjango(pyodide) {
    pyodide.globals.set("settings_module", SETTINGS_MODULE);
    const version = String(pyodide.runPython(PY_GET_DJANGO_VERSION)).trim();
    if (version !== DJANGO_VERSION) {
      throw new Error("Expected Django " + DJANGO_VERSION + " but found " + version + ".");
    }
    return version;
  }

  // ---- Single-flight, cached runtime ------------------------------------
  let runtimePromise = null;

  function getPyodideRuntime(onStatus) {
    if (runtimePromise) return runtimePromise;

    runtimePromise = (async function () {
      if (!checkWebAssembly()) {
        const err = new Error(
          "This browser does not support WebAssembly, so the Python preview cannot run."
        );
        err.step = "Checking browser support";
        err.unsupported = true;
        throw err;
      }
      assertPinnedCdn();

      let pyodide;
      let step = "Loading the Python runtime";
      try {
        onStatus("Loading Python runtime…");
        pyodide = await loadRuntime();

        step = "Installing micropip";
        onStatus("Installing micropip…");
        await installMicropip(pyodide);

        step = "Installing Django";
        onStatus("Installing Django…");
        await installDjango(pyodide);

        step = "Verifying Django";
        onStatus("Verifying Django…");
        await verifyDjango(pyodide);
      } catch (cause) {
        cause.step = step;
        throw cause;
      }
      onStatus("Ready");
      return pyodide;
    })();

    runtimePromise.catch(function () {
      runtimePromise = null;
    });
    return runtimePromise;
  }

  function resetRuntime() {
    runtimePromise = null;
  }

  // ---- Project files and rendering --------------------------------------
  function parseRequirements(text) {
    return text
      .split("\n")
      .map(function (line) {
        return line.replace(/#.*$/, "").trim();
      })
      .filter(Boolean);
  }

  async function installOne(pyodide, requirement) {
    pyodide.globals.set("spec", requirement);
    await withTimeout(pyodide.runPythonAsync(PY_INSTALL_DJANGO), "Installing " + requirement);
  }

  async function installDependencies(pyodide, requirements) {
    for (const requirement of requirements) {
      await installOne(pyodide, requirement);
    }
  }

  async function loadProjectFiles() {
    const requirementsText = await fetchText("requirements.txt", true);
    const bootstrapSource = await fetchText("preview/pyodide_bootstrap.py", false);
    const settingsSource = await fetchText("preview/preview_settings.py", false);
    return {
      requirements: requirementsText ? parseRequirements(requirementsText) : [],
      bootstrap: bootstrapSource,
      settings: settingsSource,
    };
  }

  function writeProject(pyodide, files) {
    pyodide.FS.writeFile("/home/pyodide/preview_bootstrap.py", files.bootstrap);
    pyodide.FS.writeFile("/home/pyodide/preview_settings.py", files.settings);
  }

  async function loadBootstrap(pyodide) {
    pyodide.runPython("import sys\nsys.path.insert(0, '/home/pyodide')");
    pyodide.runPython("import preview_bootstrap");
    return pyodide.pyimport("preview_bootstrap");
  }

  function renderHome(html) {
    showFrame(html);
  }

  // Only "/" is previewed in the browser. Other routes are shown by the
  // server-side project, so the preview documents that limitation.
  function renderPages(bootstrap, pyodide) {
    pyodide.globals.set("request_path", "/");
    const html = bootstrap.render_path("/");
    renderHome(html);
  }

  async function runDjangoPreview(onStatus, files) {
    const pyodide = await getPyodideRuntime(onStatus);
    writeProject(pyodide, files);
    const bootstrap = await loadBootstrap(pyodide);
    await installDependencies(pyodide, files.requirements);
    renderPages(bootstrap, pyodide);
  }

  // ---- Public entry point ----------------------------------------------
  let retryBound = false;

  function bindRetryOnce() {
    if (retryBound) return;
    const retry = $("retry");
    if (!retry) return;
    retry.addEventListener("click", function () {
      resetRuntime();
      init();
    });
    retryBound = true;
  }

  async function init() {
    bindRetryOnce();
    hideError();
    setBusy(true);
    setReady(false);
    setProgress(true);
    setStatus("Starting preview…");

    if (!checkWebAssembly()) {
      showError(
        "Checking browser support",
        "This browser does not support WebAssembly, so the Python preview cannot run. Try a current Chrome, Firefox, Safari or Edge."
      );
      setBusy(false);
      return;
    }

    try {
      const files = await loadProjectFiles();
      await runDjangoPreview(setStatus, files);
      setProgress(false);
      setBusy(false);
      setReady(true);
      setStatus("Ready");
    } catch (err) {
      const step = err.step || "Starting preview";
      showError(step, err.message || "Unexpected error.");
    }
  }

  window.codeAibcPreview = { init: init };
})();