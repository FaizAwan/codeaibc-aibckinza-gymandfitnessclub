// Loads Pyodide, runs the student's Django project in the browser, and shows the result on screen.
// Public API: runDjangoPreview(projectFiles, container)

const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.mjs";
const PROJECT_DIR = "/home/pyodide/project"; // Constant path: must not contain quotes.

let pyodideInstance = null;
let bootReady = null;
let lastFilesKey = null;

// Load Pyodide and the sqlite3 package once. Clears the cache on failure so a retry is possible.
async function loadRuntime() {
  if (pyodideInstance) return pyodideInstance;
  const { loadPyodide } = await import(PYODIDE_URL);
  const py = await loadPyodide();
  await py.loadPackage("sqlite3");
  try {
    py.runPython("import sqlite3");
  } catch (err) {
    throw new Error("sqlite3 could not be imported in Pyodide: " + err.message);
  }
  pyodideInstance = py;
  return py;
}

// Write every project file into the Pyodide virtual filesystem on every run.
function writeProject(py, projectFiles) {
  for (const [path, content] of Object.entries(projectFiles)) {
    const full = PROJECT_DIR + "/" + path;
    const dir = full.substring(0, full.lastIndexOf("/"));
    py.FS.mkdirTree(dir);
    py.FS.writeFile(full, content);
  }
}

// Boot Django once per session: set paths, drop DATABASE_URL (so SQLite is used), migrate.
async function bootDjango(py) {
  if (bootReady) return bootReady;
  bootReady = (async () => {
    py.globals.set("PROJECT_DIR", PROJECT_DIR);
    await py.runPythonAsync(`
import os, sys
sys.path.insert(0, PROJECT_DIR)
os.environ.pop("DATABASE_URL", None)
os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"
import django
django.setup()
from django.core.management import call_command
call_command("migrate", interactive=False, verbosity=0)
`);
  })();
  try {
    await bootReady;
    return bootReady;
  } catch (err) {
    bootReady = null;
    throw err;
  }
}

// Build a minimal WSGI environ, call the Django app, and return the body as text.
async function request(py, path) {
  py.globals.set("REQ_PATH", path);
  const html = await py.runPythonAsync(`
import io
from django.core.wsgi import get_wsgi_application
app = get_wsgi_application()
environ = {
    "wsgi.input": io.BytesIO(b""),
    "wsgi.errors": io.StringIO(),
    "wsgi.url_scheme": "http",
    "wsgi.version": (1, 0),
    "wsgi.multithread": False,
    "wsgi.multiprocess": False,
    "wsgi.run_once": False,
    "CONTENT_LENGTH": "0",
    "REQUEST_METHOD": "GET",
    "PATH_INFO": REQ_PATH,
    "QUERY_STRING": "",
    "SERVER_NAME": "localhost",
    "SERVER_PORT": "80",
    "SERVER_PROTOCOL": "HTTP/1.1",
    "HTTP_HOST": "localhost",
}
captured = {}
def start_response(status, headers, exc_info=None):
    captured["status"] = status
    return None
chunks = app(environ, start_response)
try:
    body = b"".join(chunks)
finally:
    if hasattr(chunks, "close"):
        chunks.close()
body.decode("utf-8", errors="replace")
`);
  return html;
}

// Show the HTML inside a sandboxed iframe. No scripts or forms run in the preview.
function showInFrame(container, html) {
  container.innerHTML = "";
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.setAttribute("title", "Django preview");
  frame.style.width = "100%";
  frame.style.height = "100%";
  frame.style.border = "0";
  frame.srcdoc = html;
  container.appendChild(frame);
}

// Show an error message in the same container so failures are never silent.
function showError(container, message) {
  container.innerHTML = "";
  const box = document.createElement("pre");
  box.style.color = "#b91c1c";
  box.style.padding = "1rem";
  box.style.whiteSpace = "pre-wrap";
  box.textContent = "Preview error:\n" + message;
  container.appendChild(box);
}

// Main entry point called by the studio: runs the project and displays the home page.
export async function runDjangoPreview(projectFiles, container) {
  try {
    const py = await loadRuntime();
    const filesKey = JSON.stringify(Object.keys(projectFiles).sort()) +
      JSON.stringify(Object.values(projectFiles).map((c) => c.length));
    if (filesKey !== lastFilesKey) {
      bootReady = null;
      lastFilesKey = filesKey;
    }
    writeProject(py, projectFiles);
    await bootDjango(py);
    const html = await request(py, "/");
    showInFrame(container, html);
  } catch (err) {
    pyodideInstance = null;
    bootReady = null;
    lastFilesKey = null;
    showError(container, err && err.message ? err.message : String(err));
  }
}