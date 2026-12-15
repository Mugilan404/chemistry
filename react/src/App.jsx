import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { api, apiUrl, getRoleFromToken } from "./api.js";
import logoUrl from "../../front/img/logo.webp";
import paymentQrUrl from "../../front/img/qr.jpeg";

const STUDENT_LOGIN = "/student-login.html";
const ADMIN_LOGIN = "/admin-login.html";

function messageFrom(error) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

function safeNavigationUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(value, window.location.origin);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function useResource(loader, dependencies = []) {
  const [state, setState] = useState({ loading: true, error: "", data: null });
  useEffect(() => {
    let active = true;
    setState({ loading: true, error: "", data: null });
    Promise.resolve().then(loader).then((data) => {
      if (active) setState({ loading: false, error: "", data });
    }).catch((error) => {
      if (active) setState({ loading: false, error: messageFrom(error), data: null });
    });
    return () => { active = false; };
  // The caller supplies stable scalar dependencies.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, dependencies);
  return state;
}

function PageFrame({ children, title, admin = false }) {
  const location = useLocation();
  const signedIn = Boolean(localStorage.getItem("token"));
  const [menuOpen, setMenuOpen] = useState(false);
  const activePath = ({
    "/materials.html": "/study_materials.html",
    "/study_materials_view.html": "/study_materials.html",
    "/materials_view.html": "/study_materials.html",
    "/testlist.html": "/online_test.html",
    "/test_ui.html": "/online_test.html",
    "/results.html": "/online_test.html",
    "/ClassDetails.html": "/online_class.html",
    "/classDetails.html": "/online_class.html"
  })[location.pathname] || location.pathname;
  const links = admin
    ? [["Admin panel", "/admin_dashboard.html"], ["Create batch", "/create-batch.html"], ["Requests", "/view_requests.html"]]
    : [["Home", "/home.html"], ["Study materials", "/study_materials.html"], ["Online tests", "/online_test.html"], ["Online classes", "/online_class.html"]];
  const logout = () => {
    localStorage.removeItem("token");
    localStorage.removeItem("role");
    localStorage.removeItem("loggedIn");
    localStorage.removeItem("user");
    window.location.assign(admin ? ADMIN_LOGIN : STUDENT_LOGIN);
  };
  return <>
    <header className="topbar">
      <nav className="nav">
        <Link className="brand" to="/home.html"><img src={logoUrl} alt="" width="40" height="40" />Elumalai's Chemistry Academy</Link>
        <button
          className="menu-toggle"
          type="button"
          aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
          aria-expanded={menuOpen}
          aria-controls="primary-navigation"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span aria-hidden="true">{menuOpen ? "×" : "☰"}</span>
        </button>
        <div className={`nav-links${menuOpen ? " is-open" : ""}`} id="primary-navigation">
          {links.map(([label, href]) => <Link key={href} to={href} aria-current={activePath === href ? "page" : undefined} onClick={() => setMenuOpen(false)}>{label}</Link>)}
          {signedIn
            ? <>{!admin && <Link to="/user_dashboard.html" aria-current={location.pathname === "/user_dashboard.html" ? "page" : undefined} onClick={() => setMenuOpen(false)}>Dashboard</Link>}<a href={STUDENT_LOGIN} onClick={(event) => { event.preventDefault(); setMenuOpen(false); logout(); }}>Logout</a></>
            : <Link to={STUDENT_LOGIN} aria-current={location.pathname === STUDENT_LOGIN ? "page" : undefined} onClick={() => setMenuOpen(false)}>Login</Link>}
        </div>
      </nav>
    </header>
    <main className="container">
      {title && <h1>{title}</h1>}
      {children}
    </main>
    <footer className="footer">For queries: 9840608224 · elumalaiphd@gmail.com · © 2026 Elumalai's Chemistry Academy</footer>
  </>;
}

function Status({ loading, error, children }) {
  if (loading) return <p className="muted" role="status">Loading…</p>;
  if (error) return <p className="error" role="alert">{error}</p>;
  return children;
}

function Field({ label, name, type = "text", required = true, ...props }) {
  return <label className="field">{label}
    {type === "textarea"
      ? <textarea name={name} required={required} {...props} />
      : <input name={name} type={type} required={required} {...props} />}
  </label>;
}

function normalizeList(data, key) {
  if (Array.isArray(data)) return data;
  return Array.isArray(data?.[key]) ? data[key] : [];
}

function LoginPage({ admin = false }) {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const data = await api(admin ? "/api/auth/admin-login" : "/api/auth/student/login", {
        method: "POST",
        body: { email: form.get("email"), password: form.get("password") }
      });
      if (admin && !data.token) throw new Error("Admin login response did not include a token.");
      localStorage.setItem("token", data.token);
      localStorage.setItem("loggedIn", "true");
      localStorage.setItem("role", data.user?.role || (admin ? "admin" : "student"));
      if (data.user) localStorage.setItem("user", JSON.stringify(data.user));
      else localStorage.removeItem("user");
      navigate(admin ? "/admin_dashboard.html" : "/user_dashboard.html", { replace: true });
    } catch (requestError) {
      setError(messageFrom(requestError));
    } finally {
      setBusy(false);
    }
  }
  return <PageFrame title={admin ? "Administrator login" : "Student login"}>
    <form className="form-panel" onSubmit={submit}>
      <h2>{admin ? "Admin account" : "Welcome back"}</h2>
      {error && <p className="error" role="alert">{error}</p>}
      <Field label="Email" name="email" type="email" autoComplete="username" />
      <Field label="Password" name="password" type="password" autoComplete="current-password" />
      <button disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      {!admin && <p>New student? <Link to="/register.html">Create an account</Link></p>}
      {admin && <p><Link to={STUDENT_LOGIN}>Student login</Link></p>}
    </form>
  </PageFrame>;
}

function RegisterPage() {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  async function submit(event) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      await api("/api/auth/register", {
        method: "POST",
        body: {
          name: form.get("name"),
          email: form.get("email"),
          password: form.get("password"),
          contact_no: form.get("contact_no"),
          designation: form.get("designation")
        }
      });
      navigate(STUDENT_LOGIN, { replace: true });
    } catch (requestError) {
      setError(messageFrom(requestError));
    }
  }
  return <PageFrame title="Create a student account">
    <form className="form-panel" onSubmit={submit}>
      {error && <p className="error" role="alert">{error}</p>}
      <Field label="Full name" name="name" maxLength="150" />
      <Field label="Email" name="email" type="email" autoComplete="email" />
      <Field label="Password (at least 12 characters)" name="password" type="password" minLength="12" autoComplete="new-password" />
      <Field label="Mobile number (10 digits)" name="contact_no" type="tel" pattern="[0-9]{10}" />
      <Field label="Designation" name="designation" maxLength="100" />
      <button>Create account</button>
    </form>
  </PageFrame>;
}

function HomePage() {
  const notices = useResource(() => api("/api/notifications/top10"));
  const popup = useResource(() => api("/api/notifications/get-popup"));
  const [hidePopup, setHidePopup] = useState(false);
  const [popupImageError, setPopupImageError] = useState(false);
  const items = normalizeList(notices.data, "notifications");
  const popupData = popup.data?.popup;
  const popupHref = safeNavigationUrl(popupData?.redirect_url);
  const showPopup = Boolean(popupData?.img_path) && !hidePopup;

  useEffect(() => {
    if (!showPopup) return undefined;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setHidePopup(true);
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [showPopup]);

  return <PageFrame>
    <section className="hero">
      <h1>Focused chemistry coaching for TN-TRB aspirants</h1>
      <p>Build strong concepts, practise previous-year questions, and prepare through regular assessments and guided revision.</p>
      <div className="inline-actions"><Link className="button" to="/study_materials.html">Explore materials</Link><Link className="button" to="/online_test.html">Explore tests</Link></div>
    </section>
    <section className="panel teaching-approach">
      <h2>Our teaching approach</h2>
      <div className="grid teaching-approach-grid">
        {["Concepts from basics to TRB level", "Exam-oriented notes", "Weekly assessments", "Previous-year question analysis", "Repeated revision cycles", "Doubt-clearing sessions"].map((item) => <div className="card teaching-approach-card" key={item}>{item}</div>)}
      </div>
    </section>
    <section className="panel">
      <h2>Latest notifications</h2>
      <Status loading={notices.loading} error={notices.error}>
        {items.length ? <ul className="notice-list">{items.map((notice, index) => <li key={notice.id || index}>{notice.description}{notice.url && <> · <a href={notice.url} target="_blank" rel="noreferrer">More details</a></>}</li>)}</ul> : <p>No notifications currently.</p>}
      </Status>
    </section>
    {showPopup && <div className="announcement-backdrop">
      <button className="announcement-scrim" type="button" aria-label="Dismiss announcement backdrop" onClick={() => setHidePopup(true)} />
      <section className="announcement-dialog" role="dialog" aria-modal="true" aria-labelledby="announcement-title">
        <div className="announcement-titlebar">
          <h2 id="announcement-title">Announcement</h2>
          <button className="announcement-close" type="button" aria-label="Close announcement" autoFocus onClick={() => setHidePopup(true)}>×</button>
        </div>
        {popupImageError
          ? <p className="error" role="alert">The announcement image could not be loaded.</p>
          : popupHref
            ? <a className="announcement-image-link" href={popupHref}><img className="announcement-image" src={popupData.img_path} alt="Open academy announcement" width="480" height="320" onError={() => setPopupImageError(true)} /></a>
            : <img className="announcement-image" src={popupData.img_path} alt="Academy announcement" width="480" height="320" onError={() => setPopupImageError(true)} />}
      </section>
    </div>}
  </PageFrame>;
}

function BatchCatalog({ kind }) {
  const configs = {
    materials: { title: "Study material batches", endpoint: "/api/batch/materials" },
    tests: { title: "Online test batches", endpoint: "/api/batch/tests" },
    classes: { title: "Online class batches", endpoint: "/api/batch/classes" }
  };
  const config = configs[kind];
  const result = useResource(() => api(config.endpoint), [config.endpoint]);
  const isStudent = getRoleFromToken() === "student";
  const enrollmentResult = useResource(
    () => isStudent ? api("/api/enroll/my-status") : Promise.resolve({ enrollments: [] }),
    [isStudent]
  );
  const enrolledBatchIds = new Map(normalizeList(enrollmentResult.data, "enrollments").map((enrollment) => [
    String(enrollment.batch_id),
    enrollment
  ]));
  const batches = normalizeList(result.data, "batches");
  const [query, setQuery] = useState("");
  const [sortOrder, setSortOrder] = useState("newest");
  const filteredBatches = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    return batches
      .filter((batch) => `${batch.batch_name} ${batch.course || ""}`.toLocaleLowerCase().includes(search))
      .sort((left, right) => sortOrder === "price"
        ? Number(left.batch_price || 0) - Number(right.batch_price || 0)
        : new Date(right.created_at || 0) - new Date(left.created_at || 0));
  }, [batches, query, sortOrder]);
  return <PageFrame title={config.title}>
    <section className="catalog-toolbar" aria-label="Filter batches">
      <label className="search-field">Search courses
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Course or batch name" />
      </label>
      <label className="field">Sort by
        <select value={sortOrder} onChange={(event) => setSortOrder(event.target.value)}>
          <option value="newest">Recently added</option>
          <option value="price">Price: low to high</option>
        </select>
      </label>
      <span className="muted">{filteredBatches.length} of {batches.length} batches</span>
    </section>
    <Status loading={result.loading} error={result.error}>
      {filteredBatches.length ? <div className="grid">{filteredBatches.map((batch) => <article className="card course-card" key={batch.batch_id}>
        <h2>{batch.batch_name}</h2>
        <p>{batch.course || batch.batch_for || config.title}</p>
        <p>{Number(batch.is_free) === 1 ? "Free" : `₹${batch.batch_price ?? "Contact us"}`}</p>
        {batch.start_date && <p>{new Date(batch.start_date).toLocaleDateString()} – {batch.end_date ? new Date(batch.end_date).toLocaleDateString() : "Flexible"}</p>}
        <div className="inline-actions">
          <Link className="button" to={kind === "materials"
            ? `/materials.html?batch_id=${encodeURIComponent(batch.batch_id)}`
            : kind === "tests"
              ? `/testlist.html?batch_id=${encodeURIComponent(batch.batch_id)}`
              : `/ClassDetails.html?batch_id=${encodeURIComponent(batch.batch_id)}`}>Browse</Link>
          {!isStudent
            ? <Link to={`/enroll.html?batch_id=${encodeURIComponent(batch.batch_id)}`}>Enroll</Link>
            : enrollmentResult.loading
              ? <span className="muted" role="status">Checking enrollment…</span>
              : enrollmentResult.error
                ? <span className="error" role="alert">Enrollment status unavailable.</span>
                : enrolledBatchIds.has(String(batch.batch_id))
                  ? <span className="status-badge" data-status="SUCCESS">{enrolledBatchIds.get(String(batch.batch_id)).payment_status === "SUCCESS" || enrolledBatchIds.get(String(batch.batch_id)).enroll_status === "granted access" ? "Already enrolled" : "Enrollment submitted"}</span>
                  : <Link to={`/enroll.html?batch_id=${encodeURIComponent(batch.batch_id)}`}>Enroll</Link>}
        </div>
      </article>)}</div> : <p>{batches.length ? "No courses match your search." : "No published batches available."}</p>}
    </Status>
  </PageFrame>;
}

function StudentDashboard() {
  const batchesResult = useResource(() => api("/api/batch/my-batches"));
  const attemptsResult = useResource(() => api("/api/attempts/my-attempts"));
  const batches = normalizeList(batchesResult.data, "batches");
  const attempts = normalizeList(attemptsResult.data, "attempts");
  if (!localStorage.getItem("token")) return <Navigate to={STUDENT_LOGIN} replace />;
  return <PageFrame title="My dashboard">
    <section className="panel">
      <h2>My batches</h2>
      <Status loading={batchesResult.loading} error={batchesResult.error}>
        {batches.length ? <div className="grid">{batches.map((batch) => {
          const batchContent = {
            Materials: { label: "Materials", path: "/materials.html" },
            Tests: { label: "Tests", path: "/testlist.html" },
            Classes: { label: "Classes", path: "/ClassDetails.html" }
          }[batch.batch_for];
          return <article className="card" key={batch.batch_id}>
            <h3>{batch.batch_name}</h3><p>{batch.batch_for}</p>
            {batchContent && <div className="inline-actions">
              <Link to={`${batchContent.path}?batch_id=${encodeURIComponent(batch.batch_id)}`}>{batchContent.label}</Link>
            </div>}
          </article>;
        })}</div> : <p>No accessible batches yet. <Link to="/study_materials.html">Browse courses</Link></p>}
      </Status>
    </section>
    <section className="panel">
      <h2>Test history</h2>
      <Status loading={attemptsResult.loading} error={attemptsResult.error}>
        {attempts.length ? <div className="table-wrap"><table><thead><tr><th>Test</th><th>Score</th><th>Date</th><th></th></tr></thead><tbody>
          {attempts.map((attempt) => <tr key={attempt.attempt_id}><td>{attempt.test_name}</td><td>{attempt.score}</td><td>{attempt.completed_at ? new Date(attempt.completed_at).toLocaleString() : "—"}</td><td><Link to={`/results.html?attempt_id=${attempt.attempt_id}`}>View result</Link></td></tr>)}
        </tbody></table></div> : <p>No submitted tests yet.</p>}
      </Status>
    </section>
  </PageFrame>;
}

function BatchItems({ kind }) {
  const location = useLocation();
  const batchId = new URLSearchParams(location.search).get("batch_id");
  const token = localStorage.getItem("token");
  const requiresStudentAccess = kind !== "materials";
  const endpoint = kind === "materials" ? `/api/materials/batch/${encodeURIComponent(batchId || "")}` : `/api/tests/batch/${encodeURIComponent(batchId || "")}`;
  const result = useResource(() => {
    if (requiresStudentAccess && !token) throw new Error("Sign in to access this batch.");
    if (!batchId) throw new Error("A batch_id query parameter is required.");
    return api(endpoint);
  }, [endpoint, token, requiresStudentAccess]);
  const items = kind === "materials" ? normalizeList(result.data, "materials") : normalizeList(result.data, "tests");
  if (requiresStudentAccess && !token) return <Navigate to={STUDENT_LOGIN} replace />;
  return <PageFrame title={kind === "materials" ? "Batch materials" : "Batch tests"}>
    <Status loading={result.loading} error={result.error}>
      {items.length ? <div className="grid">{items.map((item) => <article className="card" key={item.material_id || item.test_id}>
        <h2>{item.material_name || item.test_name}</h2>
        <p>{item.material_category || item.test_category}</p>
        {kind === "materials"
          ? <Link className="button" to={`/materials_view.html?material_id=${encodeURIComponent(item.material_id)}`}>Open material</Link>
          : <><p>{item.test_time} minutes · {item.total_questions} questions</p>
            {item.has_access ? <Link className="button" to={`/test_ui.html?test_id=${encodeURIComponent(item.test_id)}`}>Start test</Link> : <span className="locked">Batch access required</span>}
          </>}
      </article>)}</div> : <p>No {kind} available for this batch.</p>}
    </Status>
  </PageFrame>;
}

function ProtectedFile({ url }) {
  const [state, setState] = useState({ loading: true, error: "", objectUrl: "" });
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    const token = localStorage.getItem("token");
    fetch(apiUrl(url), { headers: token ? { Authorization: `Bearer ${token}` } : {} }).then(async (response) => {
      if (!response.ok) {
        let detail = "";
        try { detail = (await response.json()).message || ""; } catch { /* Response may be a file error. */ }
        throw new Error(detail || `Request failed (${response.status})`);
      }
      return response.blob();
    }).then((blob) => {
      if (!active) return;
      objectUrl = URL.createObjectURL(blob);
      setState({ loading: false, error: "", objectUrl });
    }).catch((error) => {
      if (active) setState({ loading: false, error: messageFrom(error), objectUrl: "" });
    });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [url]);
  if (state.loading) return <p>Loading protected file…</p>;
  if (state.error) return <p className="error" role="alert">{state.error}</p>;
  return <img className="question-image" src={state.objectUrl} alt="Protected course material preview" width="480" height="320" />;
}

function PdfPage({ document, pageNumber }) {
  const [visible, setVisible] = useState(false);
  const [aspectRatio, setAspectRatio] = useState("0.707");
  const pageRef = useRef(null);
  const canvasRef = useRef(null);

  useEffect(() => {
    const element = pageRef.current;
    if (!element) return undefined;
    if (!("IntersectionObserver" in window)) {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: "400px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return undefined;
    let active = true;
    let renderTask;
    let timeout;
    const canvas = canvasRef.current;
    const render = async () => {
      try {
        const page = await document.getPage(pageNumber);
        if (!active || !canvas) return;
        const baseViewport = page.getViewport({ scale: 1 });
        setAspectRatio(`${baseViewport.width} / ${baseViewport.height}`);
        const width = pageRef.current?.clientWidth || baseViewport.width;
        const viewport = page.getViewport({ scale: width / baseViewport.width });
        const outputScale = Math.min(window.devicePixelRatio || 1, 2);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas rendering is unavailable");
        canvas.width = Math.ceil(viewport.width * outputScale);
        canvas.height = Math.ceil(viewport.height * outputScale);
        renderTask = page.render({
          canvasContext: context,
          viewport,
          transform: outputScale === 1 ? null : [outputScale, 0, 0, outputScale, 0, 0]
        });
        await renderTask.promise;
      } catch (error) {
        if (active && error.name !== "RenderingCancelledException") {
          console.error(`PDF page ${pageNumber} failed to render`, error);
        }
      }
    };
    const onResize = () => {
      window.clearTimeout(timeout);
      if (renderTask) renderTask.cancel();
      timeout = window.setTimeout(render, 100);
    };
    canvas?.addEventListener("contextmenu", (event) => event.preventDefault());
    render();
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    return () => {
      active = false;
      window.clearTimeout(timeout);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
      if (renderTask) renderTask.cancel();
    };
  }, [document, pageNumber, visible]);

  return <section className="panel pdf-page" ref={pageRef} style={{ aspectRatio }}>
    <p className="muted">Page {pageNumber} of {document.numPages}</p>
    <canvas ref={canvasRef} style={{ display: "block", width: "100%", height: "auto" }} />
  </section>;
}

function PdfViewer({ url }) {
  const [state, setState] = useState({ loading: true, error: "", document: null });
  useEffect(() => {
    let active = true;
    let pdf;
    async function load() {
      try {
        const token = localStorage.getItem("token");
        const response = await fetch(apiUrl(url), {
          headers: token ? { Authorization: `Bearer ${token}` } : {}
        });
        if (!response.ok) {
          const body = await response.text();
          console.error("PDF request failed", { status: response.status, body });
          let message = `Unable to load PDF (HTTP ${response.status})`;
          try {
            message = JSON.parse(body).message || message;
          } catch {
            if (body) message = body;
          }
          throw new Error(message);
        }
        const pdfjsLib = window.pdfjsLib;
        if (!pdfjsLib) throw new Error("The PDF viewer library could not be loaded.");
        pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
        const data = await response.arrayBuffer();
        pdf = await pdfjsLib.getDocument({ data }).promise;
        if (active) setState({ loading: false, error: "", document: pdf });
      } catch (error) {
        console.error("PDF load failed", error);
        if (active) setState({ loading: false, error: messageFrom(error), document: null });
      }
    }
    load();
    return () => {
      active = false;
      if (pdf) pdf.destroy();
    };
  }, [url]);

  if (state.loading) return <p role="status">Loading PDF…</p>;
  if (state.error) return <p className="error" role="alert">{state.error}</p>;
  return <div className="pdf-pages">
    {Array.from({ length: state.document.numPages }, (_, index) =>
      <PdfPage key={index + 1} document={state.document} pageNumber={index + 1} />
    )}
  </div>;
}

function MaterialView() {
  const location = useLocation();
  const materialId = new URLSearchParams(location.search).get("material_id");
  return <PageFrame title="Course material">
    {materialId ? <PdfViewer url={`/api/materials/file/${encodeURIComponent(materialId)}`} /> : <p className="error">A material_id query parameter is required.</p>}
  </PageFrame>;
}

function ClassDetails() {
  const location = useLocation();
  const batchId = new URLSearchParams(location.search).get("batch_id");
  const result = useResource(() => batchId ? api(`/api/classes/batch/${encodeURIComponent(batchId)}`) : Promise.reject(new Error("A batch_id query parameter is required.")), [batchId]);
  const classes = normalizeList(result.data, "classes");
  const singleClass = result.data?.class;
  const items = classes.length ? classes : singleClass ? [singleClass] : [];
  if (!localStorage.getItem("token")) return <Navigate to={STUDENT_LOGIN} replace />;
  return <PageFrame title="Online classes">
    <Status loading={result.loading} error={result.error}>
      {items.length ? <div className="grid">{items.map((item) => <article className="card" key={item.class_id}>
        <h2>{item.topic}</h2><p>{item.class_date} · {item.class_time}</p>
        {item.joinclass && <a className="button" href={item.joinclass} target="_blank" rel="noreferrer">Join class</a>}
      </article>)}</div> : <p>No classes are scheduled for this batch.</p>}
    </Status>
  </PageFrame>;
}

function EnrollPage() {
  const location = useLocation();
  const batchId = new URLSearchParams(location.search).get("batch_id");
  const batchResult = useResource(() => batchId ? api(`/api/enroll/batch/${encodeURIComponent(batchId)}`) : Promise.reject(new Error("A batch_id query parameter is required.")), [batchId]);
  const batch = batchResult.data?.batch;
  const isFree = Number(batch?.is_free) === 1;
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  async function submit(event) {
    event.preventDefault();
    setError(""); setSuccess("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    form.append("batch_id", batchId);
    try {
      const data = await api("/api/enroll/submit", { method: "POST", body: form });
      setSuccess(data.message || "Enrollment request submitted.");
      formElement.reset();
    } catch (requestError) { setError(messageFrom(requestError)); }
  }
  if (!localStorage.getItem("token")) return <Navigate to={STUDENT_LOGIN} replace />;
  return <PageFrame title="Enroll in a batch">
    <Status loading={batchResult.loading} error={batchResult.error}>
      <form className="form-panel" onSubmit={submit}>
        <h2>{batch?.batch_name || "Enrollment details"}</h2>
        {batch && <p>{isFree ? "Free access" : `Price: ₹${batch.batch_price}`} · {batch.course || batch.batch_for}</p>}
        <p>Enrollment is linked to your signed-in student account.</p>
        {!isFree && <section className="payment-qr" aria-label="Payment QR code">
          <h3>Scan and pay</h3>
          <img src={paymentQrUrl} alt="Payment QR code for Sana Elumalai" width="260" height="333" />
          <p>Scan the QR code to pay, then upload your payment proof below.</p>
        </section>}
        {error && <p className="error" role="alert">{error}</p>}
        {success && <p className="success" role="status">{success}</p>}
        {!isFree && <Field label="Payment proof (JPEG, PNG, or WebP)" name="payment" type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" required />}
        <button disabled={!batch || batchResult.loading || Boolean(success)}>{isFree ? "Activate free access" : "Submit enrollment"}</button>
        {success && <Link className="button" to="/user_dashboard.html">Go to dashboard</Link>}
      </form>
    </Status>
  </PageFrame>;
}

function AuthImage({ url, alt }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    const token = localStorage.getItem("token");
    fetch(apiUrl(url), {
      headers: token ? { Authorization: `Bearer ${token}` } : {}
    }).then((response) => {
      if (!response.ok) throw new Error(`Image request failed (${response.status})`);
      return response.blob();
    }).then((blob) => {
      if (!active) return;
      objectUrl = URL.createObjectURL(blob);
      setSrc(objectUrl);
    }).catch(() => { if (active) setSrc(""); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [url]);
  return src ? <img className="question-image" src={src} alt={alt} width="480" height="320" /> : null;
}

function TestPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const testId = new URLSearchParams(location.search).get("test_id");
  const result = useResource(() => {
    if (!localStorage.getItem("token")) throw new Error("Sign in to take this test.");
    if (!testId) throw new Error("A test_id query parameter is required.");
    return api(`/api/questions/test/${encodeURIComponent(testId)}`);
  }, [testId]);
  const questions = result.data?.questions || [];
  const [current, setCurrent] = useState(0);
  const [answers, setAnswers] = useState({});
  const [started, setStarted] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [starting, setStarting] = useState(false);
  const [visited, setVisited] = useState(() => new Set());
  const submissionLock = useRef(false);
  const hasStartedRef = useRef(false);
  const submitTestRef = useRef(null);
  const attemptIdRef = useRef("");
  const fullscreenRequestedRef = useRef(false);
  const fullscreenExitedDuringStartRef = useRef(false);
  const [submitAfterFullscreenExit, setSubmitAfterFullscreenExit] = useState(false);
  useEffect(() => {
    if (result.data) setRemaining(Number(result.data.test_time || 0) * 60);
  }, [result.data]);
  useEffect(() => {
    if (!started || remaining <= 0) return undefined;
    const timerId = window.setTimeout(() => setRemaining((time) => Math.max(0, time - 1)), 1000);
    return () => window.clearTimeout(timerId);
  }, [started, remaining]);
  useEffect(() => {
    if (started && remaining === 0 && questions.length) submitTest();
  // submitTest uses the latest state at timer expiration; the timeout is the trigger only.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started, remaining]);
  useEffect(() => {
    const handleFullscreenChange = () => {
      if (!fullscreenRequestedRef.current || document.fullscreenElement) return;
      fullscreenRequestedRef.current = false;
      if (hasStartedRef.current) submitTestRef.current?.();
      else fullscreenExitedDuringStartRef.current = true;
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);
  useEffect(() => {
    if (started && submitAfterFullscreenExit) {
      setSubmitAfterFullscreenExit(false);
      submitTestRef.current?.();
    }
  }, [started, submitAfterFullscreenExit]);

  async function startTest() {
    setStarting(true);
    setError("");
    fullscreenExitedDuringStartRef.current = false;
    try {
      if (!document.fullscreenElement && !document.documentElement.requestFullscreen) {
          throw new Error("Fullscreen mode is not available in this browser.");
      }
      fullscreenRequestedRef.current = true;
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      const data = await api("/api/attempts/start", { method: "POST", body: { test_id: testId } });
      attemptIdRef.current = data.attempt_id;
      setRemaining(Number(result.data?.test_time || 0) * 60);
      setCurrent(0);
      setAnswers({});
      setVisited(new Set([0]));
      hasStartedRef.current = true;
      setStarted(true);
      if (fullscreenExitedDuringStartRef.current || !document.fullscreenElement) {
        fullscreenExitedDuringStartRef.current = false;
        fullscreenRequestedRef.current = false;
        setSubmitAfterFullscreenExit(true);
      }
    } catch (requestError) {
      fullscreenRequestedRef.current = false;
      if (document.fullscreenElement && !hasStartedRef.current) {
        try {
          await document.exitFullscreen();
        } catch (fullscreenError) {
          console.error("Could not exit fullscreen after test start failed:", fullscreenError);
        }
      }
      setError(messageFrom(requestError));
    } finally {
      setStarting(false);
    }
  }

  async function submitTest() {
    if (!attemptIdRef.current) {
      setError("This test attempt was not started correctly. Please reload and try again.");
      return;
    }
    if (submissionLock.current) return;
    submissionLock.current = true;
    setSubmitting(true); setError("");
    try {
      const data = await api("/api/tests/submit", { method: "POST", body: { test_id: testId, attempt_id: attemptIdRef.current, answers } });
      fullscreenRequestedRef.current = false;
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch (fullscreenError) {
          console.error("Could not exit fullscreen after test submission:", fullscreenError);
        }
      }
      navigate(`/results.html?attempt_id=${encodeURIComponent(data.attempt_id)}`, { replace: true });
    } catch (requestError) {
      setError(messageFrom(requestError));
      submissionLock.current = false;
      setSubmitting(false);
    }
  }

  submitTestRef.current = submitTest;

  function navigateQuestion(index) {
    setCurrent(index);
    setVisited((existing) => new Set(existing).add(index));
  }

  const question = questions[current];
  const minutes = Math.floor(remaining / 60);
  const seconds = String(remaining % 60).padStart(2, "0");
  if (!localStorage.getItem("token")) return <Navigate to={STUDENT_LOGIN} replace />;
  return <PageFrame title={result.data?.test_name || "Online test"}>
    <Status loading={result.loading} error={result.error}>
      {error && <p className="error" role="alert">{error}</p>}
      {!started ? <section className="form-panel exam-shell exam-instructions">
        <h2>Test instructions</h2>
        <p>Total questions: {questions.length} · Duration: {result.data?.test_time} minutes</p>
        <ul><li>No negative marking.</li><li>Your answers are submitted to the server when you finish or time expires.</li></ul>
        <label><input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} /> I agree to the instructions.</label>
        <p><button disabled={!agreed || !questions.length || starting} onClick={startTest}>{starting ? "Starting…" : "Start test"}</button></p>
      </section> : question ? <section className="panel exam-shell exam-session">
        <div className="exam-header">
          <span>Question {current + 1} of {questions.length}</span><span className={`timer${remaining < 300 ? " is-low" : ""}`} role="timer">{minutes}:{seconds}</span>
        </div>
        <div className="exam-layout">
          <div className="exam-question">
            <h2>{question.question_text}</h2>
            {question.question_image && <AuthImage url={question.question_image} alt="Question" />}
            {["a", "b", "c", "d"].map((letter) => {
              const value = question[`option_${letter}_text`];
              const image = question[`option_${letter}_image`];
              if (!value && !image) return null;
              const answer = letter.toUpperCase();
              return <label className="option-row" key={letter}>
                <input type="radio" name={`question-${question.question_id}`} checked={answers[question.question_id] === answer} onChange={() => setAnswers((existing) => ({ ...existing, [question.question_id]: answer }))} />
                <span>{answer}. {value}</span>
                {image && <AuthImage url={image} alt={`Option ${answer}`} />}
              </label>;
            })}
            <div className="inline-actions">
              <button disabled={current === 0} onClick={() => navigateQuestion(current - 1)}>Previous</button>
              <button disabled={current >= questions.length - 1} onClick={() => navigateQuestion(current + 1)}>Next</button>
              <button disabled={submitting} onClick={submitTest}>{submitting ? "Submitting…" : "Submit test"}</button>
            </div>
          </div>
          <aside className="question-sidebar" aria-label="Question navigation">
            <h3>Questions</h3>
            <div className="question-status-legend" aria-label="Question status legend">
              <span><i className="unopened" /> Not opened</span>
              <span><i className="unanswered" /> Unanswered</span>
              <span><i className="answered" /> Answered</span>
            </div>
            <div className="palette">
              {questions.map((item, index) => {
                const hasAnswer = Boolean(answers[item.question_id]);
                const status = hasAnswer ? "answered" : visited.has(index) ? "unanswered" : "unopened";
                return <button
                  className={`question-nav-button ${status}${current === index ? " is-current" : ""}`}
                  type="button"
                  key={item.question_id}
                  aria-label={`Go to question ${index + 1}, ${status}`}
                  aria-current={index === current ? "step" : undefined}
                  onClick={() => navigateQuestion(index)}
                >{index + 1}</button>;
              })}
            </div>
          </aside>
        </div>
      </section> : <p>No questions were found for this test.</p>}
    </Status>
  </PageFrame>;
}

function ResultPage() {
  const location = useLocation();
  const attemptId = new URLSearchParams(location.search).get("attempt_id");
  const result = useResource(() => {
    if (!localStorage.getItem("token")) throw new Error("Sign in to view this result.");
    if (!attemptId) throw new Error("An attempt_id query parameter is required.");
    return api(`/api/tests/result/${encodeURIComponent(attemptId)}`);
  }, [attemptId]);
  const summary = result.data?.result;
  if (!localStorage.getItem("token")) return <Navigate to={STUDENT_LOGIN} replace />;
  return <PageFrame title="Test result">
    <Status loading={result.loading} error={result.error}>
      {summary && <>
        <section className="panel"><h2>{summary.test_name}</h2>
          <p>Score: {summary.score} / {summary.total_questions}</p>
          <p>Correct answers: {summary.correct_answers}</p>
          <p>Submitted: {summary.completed_at ? new Date(summary.completed_at).toLocaleString() : "—"}</p>
          <Link className="button" to="/user_dashboard.html">Back to dashboard</Link>
        </section>
        {(summary.questions || []).map((question, index) => <article className="panel" key={question.question_id}>
          <h3>Q{index + 1}. {question.question_text}</h3>
          {question.question_image && <AuthImage url={question.question_image} alt="Question" />}
          {["a", "b", "c", "d"].map((letter) => {
            const text = question[`option_${letter}_text`];
            const image = question[`option_${letter}_image`];
            if (!text && !image) return null;
            const correct = question.correct_answer === letter.toUpperCase();
            const selected = question.selected_option === letter.toUpperCase();
            return <div className={`option-row ${correct ? "success" : ""}`} key={letter}>
              <span>{letter.toUpperCase()}. {text}{correct ? " · Correct answer" : ""}{selected && !correct ? " · Your answer" : ""}</span>
              {image && <AuthImage url={image} alt={`Option ${letter.toUpperCase()}`} />}
            </div>;
          })}
        </article>)}
      </>}
    </Status>
  </PageFrame>;
}

const ADMIN_CARDS = [
  ["Create batch", "/create-batch.html"], ["View enrollment requests", "/view_requests.html"],
  ["Update enrollment status", "/status_updation.html"], ["Upload study material", "/upload_material.html"],
  ["Create test", "/create_test.html"], ["Edit test questions", "/edit_test.html"],
  ["Upload question images", "/image_upload.html"], ["Create online class", "/create_class.html"],
  ["Delete online class", "/delete_class.html"], ["Create notification", "/create_notification.html"],
  ["Create popup announcement", "/create_popup.html"], ["Delete notification", "/delete_notification.html"]
];

function AdminOnly({ children }) {
  if (!localStorage.getItem("token")) return <Navigate to={ADMIN_LOGIN} replace />;
  if (getRoleFromToken() !== "admin") {
    return <PageFrame title="Administrator access required"><p className="error">This page is available to administrators only.</p><Link to={ADMIN_LOGIN}>Admin login</Link></PageFrame>;
  }
  return children;
}

function StatusBadge({ value }) {
  const status = String(value || "").toUpperCase();
  return <span className="status-badge" data-status={["PENDING", "SUCCESS", "FAILED"].includes(status) ? status : ""}>{value || "—"}</span>;
}

function SearchableTable({ items, columns, label, emptyMessage }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const filteredItems = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    if (!search) return items;
    return items.filter((item) => columns.some((column) => {
      const value = column.searchValue ? column.searchValue(item) : item[column.key];
      return String(value ?? "").toLocaleLowerCase().includes(search);
    }));
  }, [columns, items, query]);
  const pageCount = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const visibleItems = filteredItems.slice((page - 1) * pageSize, page * pageSize);

  return <>
    <div className="admin-table-tools">
      <label className="search-field">{label} search
        <input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} />
      </label>
      <span className="muted" role="status">{filteredItems.length} result{filteredItems.length === 1 ? "" : "s"}</span>
    </div>
    {visibleItems.length ? <div className="table-wrap">
      <table>
        <thead><tr>{columns.map((column) => <th key={column.key}>{column.label}</th>)}</tr></thead>
        <tbody>{visibleItems.map((item, index) => <tr key={item.enroll_id || item.batch_id || item.id || item.notification_id || index}>
          {columns.map((column) => <td key={column.key}>{column.render ? column.render(item) : item[column.key] || "—"}</td>)}
        </tr>)}</tbody>
      </table>
    </div> : <p className="empty-state">{query ? "No matching records." : emptyMessage}</p>}
    <nav className="pagination" aria-label={`${label} table pagination`}>
      <span className="muted">Page {page} of {pageCount}</span>
      <div className="pagination-controls">
        <button type="button" disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>Previous</button>
        <button type="button" disabled={page >= pageCount} onClick={() => setPage((current) => Math.min(pageCount, current + 1))}>Next</button>
      </div>
    </nav>
  </>;
}

function AdminSidebar() {
  const location = useLocation();
  return <aside className="admin-sidebar">
    <h2>Admin workspace</h2>
    <nav aria-label="Administrator sections">
      <Link to="/admin_dashboard.html" aria-current={location.pathname === "/admin_dashboard.html" ? "page" : undefined}>Overview</Link>
      {ADMIN_CARDS.map(([label, href]) => <Link key={href} to={href} aria-current={location.pathname === href ? "page" : undefined}>{label}</Link>)}
    </nav>
  </aside>;
}

function AdminDashboard() {
  const batchesResult = useResource(() => api("/api/batch"));
  const requestsResult = useResource(() => api("/api/enroll/admin/requests"));
  const batches = normalizeList(batchesResult.data, "batches").length
    ? normalizeList(batchesResult.data, "batches")
    : normalizeList(batchesResult.data, "data");
  const requests = normalizeList(requestsResult.data, "data");
  return <PageFrame admin title="Admin dashboard">
    <div className="admin-dashboard">
      <AdminSidebar />
      <div className="admin-content">
        <section className="metric-grid" aria-label="Academy overview">
          <article className="metric-card"><span>All batches</span><strong>{batchesResult.loading ? "…" : batchesResult.error ? "—" : batches.length}</strong></article>
          <article className="metric-card"><span>Pending enrollments</span><strong>{requestsResult.loading ? "…" : requestsResult.error ? "—" : requests.length}</strong></article>
          <article className="metric-card"><span>Published courses</span><strong>{batchesResult.loading ? "…" : batchesResult.error ? "—" : batches.filter((batch) => batch.status === "published").length}</strong></article>
        </section>
        {(batchesResult.error || requestsResult.error) && <p className="error" role="alert">{batchesResult.error || requestsResult.error}</p>}
        <div className="section-heading"><div><p className="eyebrow">ACADEMY OPERATIONS</p><h2>Manage your learning platform</h2></div><Link className="button" to="/create-batch.html">Create a batch</Link></div>
        <section className="panel">
          <h2>Enrollment requests</h2>
          <Status loading={requestsResult.loading} error={requestsResult.error}>
            <SearchableTable label="Enrollment" items={requests} emptyMessage="No pending enrollment requests." columns={[
              { key: "username", label: "Student", searchValue: (item) => item.username || item.name },
              { key: "email", label: "Email" },
              { key: "batch_name", label: "Batch" },
              { key: "payment_status", label: "Payment", render: (item) => <StatusBadge value={item.payment_status || "PENDING"} /> },
              { key: "action", label: "Action", render: (item) => <Link to={`/grant_access.html?enroll_id=${encodeURIComponent(item.enroll_id)}`}>Review</Link> }
            ]} />
          </Status>
        </section>
        <section className="panel">
          <h2>Recent batches</h2>
          <Status loading={batchesResult.loading} error={batchesResult.error}>
            <SearchableTable label="Batch" items={batches} emptyMessage="No batches have been created." columns={[
              { key: "batch_name", label: "Batch" },
              { key: "course", label: "Course", searchValue: (item) => item.course || item.batch_for },
              { key: "batch_for", label: "Type" },
              { key: "status", label: "Status" },
              { key: "batch_price", label: "Price", render: (item) => Number(item.is_free) === 1 ? "Free" : `₹${item.batch_price}` }
            ]} />
          </Status>
        </section>
      </div>
    </div>
  </PageFrame>;
}

function AdminForm({ kind }) {
  const navigate = useNavigate();
  const batchResult = useResource(() => api("/api/batch"), []);
  const allBatches = normalizeList(batchResult.data, "batches").length ? normalizeList(batchResult.data, "batches") : normalizeList(batchResult.data, "data");
  const requiredBatchType = { class: "Classes", material: "Materials", test: "Tests", images: "Tests" }[kind];
  const batches = requiredBatchType ? allBatches.filter((batch) => batch.batch_for === requiredBatchType) : allBatches;
  const [selectedBatch, setSelectedBatch] = useState("");
  const imageTestsResult = useResource(
    () => selectedBatch && kind === "images"
      ? api(`/api/tests/batch/${encodeURIComponent(selectedBatch)}`)
      : Promise.resolve({ tests: [] }),
    [selectedBatch, kind]
  );
  const imageTests = normalizeList(imageTestsResult.data, "tests");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState(false);
  const [createdTestId, setCreatedTestId] = useState("");
  const [uploadedImageNames, setUploadedImageNames] = useState([]);
  const titles = {
    batch: "Create batch", class: "Create online class", material: "Upload study material",
    test: "Create online test", notification: "Create notification", popup: "Create popup announcement",
    images: "Upload question images"
  };
  const title = titles[kind] || "Administrator tool";
  async function submit(event) {
    event.preventDefault(); setError(""); setSuccess(""); setBusy(true);
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    let activeTestId = kind === "test" ? createdTestId : "";
    try {
      let data;
      if (kind === "batch") {
        data = await api("/api/batch/create", { method: "POST", body: {
          batch_name: form.get("batch_name"), batch_for: form.get("batch_for"), batch_price: form.get("batch_price"),
          start_date: form.get("start_date") || undefined, end_date: form.get("end_date") || undefined,
          course: form.get("course"), is_free: form.get("is_free") === "true",
          status: form.get("status"), batch_expiry: form.get("batch_expiry") || undefined
        } });
      } else if (kind === "class") {
        data = await api("/api/classes/create", { method: "POST", body: {
          batch_id: form.get("batch_id"), topic: form.get("topic"), class_date: form.get("class_date"),
          class_time: form.get("class_time"), joinclass: form.get("joinclass")
        } });
      } else if (kind === "material") {
        const file = form.get("file");
        if (!(file instanceof File) || file.size === 0 || !file.name.toLowerCase().endsWith(".pdf")) {
          throw new Error("Choose a non-empty PDF file.");
        }
        if (file.size > 10 * 1024 * 1024) throw new Error("The PDF must not exceed 10 MB.");
        data = await api("/api/materials/upload", { method: "POST", body: form });
      } else if (kind === "test") {
        const file = form.get("questions_csv");
        if (!(file instanceof File) || file.size > 5 * 1024 * 1024 || !file.name.toLowerCase().endsWith(".csv")) {
          throw new Error("Choose a CSV question file no larger than 5 MB.");
        }
        const questions = parseCsv(await file.text());
        if (questions.length > 1000) throw new Error("A test may contain at most 1,000 questions.");
        if (questions.length !== Number(form.get("total_questions"))) {
          throw new Error("The question count must match the number of CSV rows.");
        }
        const imageFields = [
          "question_image",
          "option_a_image", "option_b_image", "option_c_image", "option_d_image"
        ];
        const imageReferences = [...new Set(questions.flatMap((question) =>
          imageFields.map((field) => String(question[field] || "").trim()).filter(Boolean)
        ))];
        const invalidImageReferences = imageReferences.filter((name) =>
          /[\\/]/.test(name) || !/\.(jpe?g|png|webp)$/i.test(name)
        );
        if (invalidImageReferences.length) {
          throw new Error(`Use image filenames only in the CSV: ${invalidImageReferences.join(", ")}`);
        }
        const imageFiles = form.getAll("question_images").filter((file) =>
          file instanceof File && file.size > 0
        );
        if (imageFiles.some((file) => file.size > 2 * 1024 * 1024)) {
          throw new Error("Each question image must not exceed 2 MB.");
        }
        const uploadedNames = new Set(uploadedImageNames.map((name) => name.toLowerCase()));
        const availableNames = new Set([
          ...uploadedNames,
          ...imageFiles.map((file) => file.name.toLowerCase())
        ]);
        const missingImages = imageReferences.filter((name) => !availableNames.has(name.toLowerCase()));
        if (missingImages.length) {
          throw new Error(`Select the image files referenced by the CSV: ${missingImages.join(", ")}`);
        }
        const selectedNames = imageFiles.map((file) => file.name.toLowerCase());
        if (new Set(selectedNames).size !== selectedNames.length) {
          throw new Error("Question image filenames must be unique.");
        }
        questions.forEach((question, index) => {
          if (!["A", "B", "C", "D"].includes(String(question.correct_answer || "").toUpperCase())) {
            throw new Error(`CSV row ${index + 2} needs a correct_answer from A to D.`);
          }
        });
        if (!activeTestId) {
          const created = await api("/api/tests", { method: "POST", body: {
            batch_id: form.get("batch_id"), test_name: form.get("test_name"), test_category: form.get("test_category"),
            test_time: form.get("test_time"), total_questions: form.get("total_questions")
          } });
          activeTestId = String(created.test_id);
          setCreatedTestId(activeTestId);
        }
        const pendingImages = imageFiles.filter((file) => !uploadedNames.has(file.name.toLowerCase()));
        for (let index = 0; index < pendingImages.length; index += 5) {
          const imageForm = new FormData();
          imageForm.append("batch_id", form.get("batch_id"));
          imageForm.append("test_id", activeTestId);
          const chunk = pendingImages.slice(index, index + 5);
          chunk.forEach((file) => imageForm.append("images", file));
          await api("/api/questions/upload-images", { method: "POST", body: imageForm });
          chunk.forEach((file) => uploadedNames.add(file.name.toLowerCase()));
          setUploadedImageNames([...uploadedNames]);
        }
        data = await api(`/api/questions/upload/${activeTestId}`, { method: "POST", body: { questions } });
      } else if (kind === "notification") {
        data = await api("/api/notifications", { method: "POST", body: { description: form.get("description"), url: form.get("url") } });
      } else if (kind === "popup") {
        data = await api("/api/notifications/create-popup", { method: "POST", body: form });
      } else if (kind === "images") {
        data = await api("/api/questions/upload-images", { method: "POST", body: form });
      }
      setSuccess(data?.message || "Completed successfully.");
      formElement.reset();
      if (kind === "test") {
        setCreatedTestId("");
        setUploadedImageNames([]);
      }
    } catch (requestError) {
      const message = messageFrom(requestError);
      setError(activeTestId
        ? `Test ${activeTestId} was created. ${message} Retry this form to continue with the same test.`
        : message);
    }
    finally { setBusy(false); }
  }
  const batchSelect = <label className="field">Batch<select name="batch_id" required defaultValue="" onChange={kind === "images" ? (event) => setSelectedBatch(event.target.value) : undefined}>
    <option value="" disabled>Select a {requiredBatchType ? requiredBatchType.toLowerCase() : ""} batch</option>{batches.map((batch) => <option key={batch.batch_id} value={batch.batch_id}>{batch.batch_name}</option>)}
  </select></label>;
  return <PageFrame admin title={title}>
    {(kind === "class" || kind === "material" || kind === "test" || kind === "images") && <Status loading={batchResult.loading} error={batchResult.error}>{null}</Status>}
    <form className="form-panel" onSubmit={submit}>
      {error && <p className="error" role="alert">{error}</p>}
      {success && <p className="success" role="status">{success}</p>}
      {kind === "batch" && <>
        <Field label="Batch name" name="batch_name" maxLength="150" />
        <label className="field">Batch type<select name="batch_for" required><option>Materials</option><option>Tests</option><option>Classes</option></select></label>
        <Field label="Course" name="course" required={false} maxLength="150" />
        <Field label="Price" name="batch_price" type="number" min="0" step="1" defaultValue="0" />
        <label className="field">Free batch<select name="is_free"><option value="false">No</option><option value="true">Yes</option></select></label>
        <label className="field">Publication status<select name="status"><option value="draft">Draft</option><option value="published">Published</option></select></label>
        <Field label="Start date" name="start_date" type="date" required={false} />
        <Field label="End date" name="end_date" type="date" required={false} />
        <Field label="Batch expiry" name="batch_expiry" type="date" required={false} />
      </>}
      {kind === "class" && <>{batchSelect}<Field label="Topic" name="topic" maxLength="255" /><Field label="Class date" name="class_date" type="date" /><Field label="Class time" name="class_time" maxLength="50" /><Field label="Join URL (HTTPS)" name="joinclass" type="url" pattern="https://.*" maxLength="500" /></>}
      {kind === "material" && <>{batchSelect}<Field label="Material name" name="material_name" maxLength="255" />
        <label className="field">Category<select name="material_category" required><option value="Notes">Notes</option><option value="Question Bank">Question Bank</option><option value="Reference">Reference</option></select></label>
        <Field label="PDF file (max 10 MB)" name="file" type="file" accept=".pdf,application/pdf" /></>}
      {kind === "test" && <>{batchSelect}
        {createdTestId && <p className="muted">Continuing test {createdTestId}; retrying will not create a duplicate test.</p>}
        <Field label="Test name (max 30 chars)" name="test_name" maxLength="30" /><Field label="Category (max 30 chars)" name="test_category" maxLength="30" /><Field label="Duration in minutes" name="test_time" type="number" min="1" max="600" /><Field label="Question count" name="total_questions" type="number" min="1" max="1000" /><Field label="Question CSV (max 5 MB)" name="questions_csv" type="file" accept=".csv,text/csv" />
        <Field label="Question images referenced by the CSV (JPEG, PNG, WebP; max 2 MB each)" name="question_images" type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" multiple required={false} />
        <p className="muted">Select every file named in the CSV's question_image and option_*_image columns. Filenames are matched without regard to letter case.</p>
      </>}
      {kind === "notification" && <><Field label="Description" name="description" type="textarea" maxLength="1000" /><Field label="URL (optional)" name="url" type="url" required={false} maxLength="500" /></>}
      {kind === "popup" && <><Field label="Redirect URL (optional)" name="redirect_url" type="url" required={false} maxLength="500" /><Field label="Popup image" name="image" type="file" accept="image/jpeg,image/png,image/webp" /></>}
      {kind === "images" && <>{batchSelect}
        <label className="field">Test<select name="test_id" required defaultValue=""><option value="" disabled>Select a test</option>{imageTests.map((test) => <option key={test.test_id} value={test.test_id}>{test.test_name}</option>)}</select></label>
        <Field label="Images (max 5 per request, 2 MB each)" name="images" type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" multiple />
      </>}
      <button disabled={busy}>{busy ? "Saving…" : "Submit"}</button>
    </form>
    <button className="button" onClick={() => navigate("/admin_dashboard.html")}>Back to dashboard</button>
  </PageFrame>;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') { value += '"'; index += 1; }
      else if (character === '"') quoted = false;
      else value += character;
    } else if (character === '"' && value.length === 0) quoted = true;
    else if (character === '"') value += character;
    else if (character === ",") { row.push(value.trim()); value = ""; }
    else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      row.push(value.trim()); value = "";
      if (row.some(Boolean)) rows.push(row);
      row = [];
    } else value += character;
  }
  row.push(value.trim());
  if (row.some(Boolean)) rows.push(row);
  if (quoted) throw new Error("The CSV contains an unterminated quoted field.");
  if (rows.length < 2) throw new Error("The CSV must include a header row and at least one question.");
  const headers = rows.shift().map((header) => header.replace(/^\uFEFF/, "").trim());
  return rows.map((columns, rowIndex) => {
    if (columns.length !== headers.length) throw new Error(`CSV row ${rowIndex + 2} has the wrong number of columns.`);
    return Object.fromEntries(headers.map((header, index) => [header, columns[index]]));
  });
}

function AdminDataPage({ kind }) {
  const navigate = useNavigate();
  const endpoint = kind === "requests" ? "/api/enroll/admin/requests"
    : kind === "enrollments" ? "/api/enroll/admin/fetchenroll"
      : kind === "notifications" ? "/api/notifications"
        : "/api/batch";
  const result = useResource(() => api(endpoint), [endpoint]);
  const items = normalizeList(result.data, kind === "notifications" ? "notifications" : kind === "requests" ? "data" : kind === "enrollments" ? "enrollments" : "batches");
  const title = kind === "requests" ? "Enrollment requests" : kind === "enrollments" ? "Update enrollment status" : kind === "notifications" ? "Delete notifications" : "Available batches";
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  async function updateStatus(event, enrollment) {
    event.preventDefault(); setError("");
    const status = new FormData(event.currentTarget).get("enroll_status");
    setWorking(String(enrollment.enroll_id));
    try {
      await api("/api/enroll/admin/update-status", { method: "POST", body: { enroll_id: enrollment.enroll_id, enroll_status: status } });
      window.location.reload();
    } catch (requestError) { setError(messageFrom(requestError)); setWorking(""); }
  }
  async function removeNotification(id) {
    setWorking(String(id)); setError("");
    try { await api(`/api/notifications/${encodeURIComponent(id)}`, { method: "DELETE" }); window.location.reload(); }
    catch (requestError) { setError(messageFrom(requestError)); setWorking(""); }
  }
  return <PageFrame admin title={title}>
    {error && <p className="error" role="alert">{error}</p>}
    <Status loading={result.loading} error={result.error}>
      <SearchableTable label={title} items={items} emptyMessage="No records found." columns={[
        {
          key: "name",
          label: "Name",
          searchValue: (item) => item.name || item.username || item.description || item.batch_name,
          render: (item) => item.name || item.username || item.description || item.batch_name || "—"
        },
        {
          key: "details",
          label: "Email / details",
          searchValue: (item) => item.user_email || item.email || item.url || item.batch_for,
          render: (item) => item.user_email || item.email || item.url || item.batch_for || "—"
        },
        {
          key: "status",
          label: "Batch / status",
          searchValue: (item) => item.batch_name || item.enroll_status || item.status,
          render: (item) => item.payment_status
            ? <><span>{item.batch_name || "—"}</span><br /><StatusBadge value={item.payment_status} /></>
            : item.batch_name || item.enroll_status || item.status || "—"
        },
        {
          key: "action",
          label: "Action",
          render: (item) => kind === "requests"
            ? <Link to={`/grant_access.html?enroll_id=${encodeURIComponent(item.enroll_id)}`}>Review / grant access</Link>
            : kind === "enrollments" ? <form onSubmit={(event) => updateStatus(event, item)}>
              <select name="enroll_status" defaultValue={item.enroll_status} aria-label={`Status for enrollment ${item.enroll_id}`}><option value="enrolled">Enrolled</option><option value="granted access">Access granted</option><option value="sent material">Material sent</option></select>{" "}
              <button disabled={working === String(item.enroll_id)}>Update</button>
            </form>
              : kind === "notifications" ? <button disabled={working === String(item.id || item.notification_id)} onClick={() => removeNotification(item.id || item.notification_id)}>Delete</button>
                : <span>{item.batch_id}</span>
        }
      ]} />
    </Status>
    <div className="inline-actions"><Link className="button" to="/admin_dashboard.html">Admin dashboard</Link>
      {kind === "batches" && <button onClick={() => navigate("/create-batch.html")}>Create batch</button>}</div>
  </PageFrame>;
}

function GrantAccessPage() {
  const location = useLocation();
  const enrollId = new URLSearchParams(location.search).get("enroll_id");
  const details = useResource(() => enrollId ? api(`/api/enroll/${encodeURIComponent(enrollId)}`) : Promise.reject(new Error("An enroll_id query parameter is required.")), [enrollId]);
  const enrollment = details.data?.data || details.data;
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  async function submit(event) {
    event.preventDefault(); setError(""); setSuccess("");
    const form = new FormData(event.currentTarget);
    try {
      const data = await api("/api/access/grant", { method: "POST", body: {
        enroll_id: enrollId, email: enrollment?.email, batch_id: enrollment?.batch_id,
        payment_status: form.get("payment_status"), paid_through: form.get("paid_through")
      } });
      setSuccess(data.message || "Batch access granted.");
    } catch (requestError) { setError(messageFrom(requestError)); }
  }
  return <PageFrame admin title="Review enrollment and grant access">
    <Status loading={details.loading} error={details.error}>
      <form className="form-panel" onSubmit={submit}>
        <p>Student: {enrollment?.username || enrollment?.name} · {enrollment?.email}</p>
        <p>Batch: {enrollment?.batch_name}</p>
        {enrollment?.payment_image && <ProtectedFile url={enrollment.payment_image} />}
        {error && <p className="error" role="alert">{error}</p>}
        {success && <p className="success" role="status">{success}</p>}
        <label className="field">Payment status<select name="payment_status"><option value="SUCCESS">SUCCESS</option><option value="PENDING">PENDING</option><option value="FAILED">FAILED</option></select></label>
        <label className="field">Paid through<select name="paid_through"><option value="UPI">UPI</option><option value="CARD">Card</option><option value="NET_BANKING">Net banking</option><option value="CASH">Cash</option><option value="FREE">Free</option></select></label>
        <button>Grant access</button>
        <Link className="button" to="/admin_dashboard.html">Go to dashboard</Link>
      </form>
    </Status>
  </PageFrame>;
}

function RevokeAccessPage() {
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  async function submit(event) {
    event.preventDefault(); setError(""); setSuccess("");
    const form = new FormData(event.currentTarget);
    try {
      const data = await api("/api/batch/revoke", { method: "DELETE", body: { email: form.get("email"), batch_id: form.get("batch_id") } });
      setSuccess(data.message || "Access revoked.");
    } catch (requestError) { setError(messageFrom(requestError)); }
  }
  return <PageFrame admin title="Revoke batch access">
    <form className="form-panel" onSubmit={submit}>
      {error && <p className="error" role="alert">{error}</p>}{success && <p className="success" role="status">{success}</p>}
      <Field label="Student email" name="email" type="email" />
      <Field label="Batch ID" name="batch_id" type="number" min="1" />
      <button>Revoke access</button>
    </form>
  </PageFrame>;
}

function DeleteClassPage() {
  const location = useLocation();
  const batchesResult = useResource(() => api("/api/batch"), []);
  const batches = normalizeList(batchesResult.data, "batches");
  const initialId = new URLSearchParams(location.search).get("batch_id") || "";
  const [batchId, setBatchId] = useState(initialId);
  const classesResult = useResource(
    () => batchId ? api(`/api/classes/batch/${encodeURIComponent(batchId)}`) : Promise.resolve({ classes: [] }),
    [batchId]
  );
  const classes = normalizeList(classesResult.data, "classes");
  const [error, setError] = useState("");
  async function removeClass(id) {
    setError("");
    try { await api(`/api/classes/${encodeURIComponent(id)}`, { method: "DELETE" }); window.location.reload(); }
    catch (requestError) { setError(messageFrom(requestError)); }
  }
  return <PageFrame admin title="Delete online class">
    <Status loading={batchesResult.loading} error={batchesResult.error}>
      <label className="field">Batch<select value={batchId} onChange={(event) => setBatchId(event.target.value)}><option value="">Select a batch</option>{batches.map((batch) => <option key={batch.batch_id} value={batch.batch_id}>{batch.batch_name}</option>)}</select></label>
    </Status>
    {error && <p className="error" role="alert">{error}</p>}
    <Status loading={classesResult.loading} error={classesResult.error}>
      {(classes.length ? classes : classesResult.data?.class ? [classesResult.data.class] : []).map((item) => <article className="card" key={item.class_id}><h3>{item.topic}</h3><p>{item.class_date} · {item.class_time}</p><button onClick={() => removeClass(item.class_id)}>Delete class</button></article>)}
    </Status>
  </PageFrame>;
}

function EditTestPage() {
  const batchesResult = useResource(() => api("/api/batch"), []);
  const batches = normalizeList(batchesResult.data, "batches").filter((batch) => batch.batch_for === "Tests");
  const [batchId, setBatchId] = useState("");
  const testsResult = useResource(() => batchId ? api(`/api/tests/batch/${encodeURIComponent(batchId)}`) : Promise.resolve({ tests: [] }), [batchId]);
  const tests = normalizeList(testsResult.data, "tests");
  const [testId, setTestId] = useState("");
  const [questionId, setQuestionId] = useState("");
  const [field, setField] = useState("");
  const [newValue, setNewValue] = useState("");
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState("");
  const questionsResult = useResource(
    () => testId ? api(`/api/tests/questions/${encodeURIComponent(testId)}`) : Promise.resolve({ questions: [] }),
    [testId, version]
  );
  const questions = normalizeList(questionsResult.data, "questions");
  const [error, setError] = useState("");
  const selectedQuestion = questions.find((question) => String(question.question_id) === questionId);
  const questionFields = [
    ["question_type", "Question type"], ["question_text", "Question text"],
    ["question_image", "Question image filename"], ["option_a_type", "Option A type"],
    ["option_a_text", "Option A text"], ["option_a_image", "Option A image filename"],
    ["option_b_type", "Option B type"], ["option_b_text", "Option B text"],
    ["option_b_image", "Option B image filename"], ["option_c_type", "Option C type"],
    ["option_c_text", "Option C text"], ["option_c_image", "Option C image filename"],
    ["option_d_type", "Option D type"], ["option_d_text", "Option D text"],
    ["option_d_image", "Option D image filename"], ["correct_answer", "Correct answer"],
    ["reference_text", "Reference text"]
  ];
  async function saveQuestion(event) {
    event.preventDefault(); setError(""); setSuccess(""); setBusy(true);
    try {
      const data = await api("/api/tests/edit-question", { method: "PUT", body: {
        test_id: testId, question_id: questionId, field, new_value: newValue
      } });
      setSuccess(data.message || "Question updated.");
      setVersion((value) => value + 1);
    } catch (requestError) { setError(messageFrom(requestError)); }
    finally { setBusy(false); }
  }
  return <PageFrame admin title="Edit test questions">
    <section className="panel form-grid">
      <label className="field">Test batch<select value={batchId} onChange={(event) => { setBatchId(event.target.value); setTestId(""); setQuestionId(""); }}><option value="">Select a batch</option>{batches.map((batch) => <option key={batch.batch_id} value={batch.batch_id}>{batch.batch_name}</option>)}</select></label>
      <label className="field">Test<select value={testId} onChange={(event) => { setTestId(event.target.value); setQuestionId(""); }} disabled={!batchId}><option value="">Select a test</option>{tests.map((test) => <option key={test.test_id} value={test.test_id}>{test.test_name}</option>)}</select></label>
      <label className="field">Question<select value={questionId} onChange={(event) => setQuestionId(event.target.value)} disabled={!testId}><option value="">Select a question</option>{questions.map((question, index) => <option key={question.question_id} value={question.question_id}>{index + 1}. {(question.question_text || "Image question").slice(0, 90)}</option>)}</select></label>
    </section>
    <Status loading={batchesResult.loading || Boolean(batchId && testsResult.loading) || Boolean(testId && questionsResult.loading)} error={batchesResult.error || testsResult.error || questionsResult.error}>
      {selectedQuestion && <form className="form-panel" onSubmit={saveQuestion}>
        <h2>Update question {selectedQuestion.question_id}</h2>
        <p className="muted">{selectedQuestion.question_text || "Image-based question"}</p>
        {error && <p className="error" role="alert">{error}</p>}
        {success && <p className="success" role="status">{success}</p>}
        <label className="field">Field to update<select value={field} onChange={(event) => { setField(event.target.value); setNewValue(""); }} required>
          <option value="">Select a field</option>{questionFields.map(([name, label]) => <option key={name} value={name}>{label}</option>)}
        </select></label>
        {["question_type", "option_a_type", "option_b_type", "option_c_type", "option_d_type"].includes(field)
          ? <label className="field">New value<select value={newValue} onChange={(event) => setNewValue(event.target.value)} required><option value="">Select type</option><option value="text">Text</option><option value="image">Image</option></select></label>
          : field === "correct_answer"
            ? <label className="field">New correct answer<select value={newValue} onChange={(event) => setNewValue(event.target.value)} required><option value="">Select answer</option>{["A", "B", "C", "D"].map((answer) => <option key={answer}>{answer}</option>)}</select></label>
            : <Field label="New value" name="new_value" type={["question_text", "reference_text"].includes(field) ? "textarea" : "text"} value={newValue} onChange={(event) => setNewValue(event.target.value)} maxLength="10000" required={Boolean(field)} />}
        <button disabled={busy || !field}>{busy ? "Saving…" : "Save change"}</button>
      </form>}
    </Status>
  </PageFrame>;
}

function PublicNotifications() {
  const result = useResource(() => api("/api/notifications"));
  const notifications = normalizeList(result.data, "notifications");
  return <PageFrame title="Notifications"><Status loading={result.loading} error={result.error}>
    {notifications.length
      ? notifications.map((item, index) => <article className="panel" key={item.id || item.notification_id || index}><p>{item.description}</p>{item.url && <a href={item.url} rel="noreferrer">{item.url}</a>}</article>)
      : <p className="empty-state">No notifications are available.</p>}
  </Status></PageFrame>;
}

function RouteTable() {
  return <Routes>
    <Route path="/" element={<HomePage />} />
    <Route path="/index.html" element={<HomePage />} />
    <Route path="/home.html" element={<HomePage />} />
    <Route path="/student-login.html" element={<LoginPage />} />
    <Route path="/login.html" element={<LoginPage />} />
    <Route path="/admin-login.html" element={<LoginPage admin />} />
    <Route path="/register.html" element={<RegisterPage />} />
    <Route path="/user_dashboard.html" element={<StudentDashboard />} />
    <Route path="/admin_dashboard.html" element={<AdminOnly><AdminDashboard /></AdminOnly>} />
    <Route path="/study_materials.html" element={<BatchCatalog kind="materials" />} />
    <Route path="/online_test.html" element={<BatchCatalog kind="tests" />} />
    <Route path="/online_class.html" element={<BatchCatalog kind="classes" />} />
    <Route path="/materials.html" element={<BatchItems kind="materials" />} />
    <Route path="/study_materials_view.html" element={<BatchItems kind="materials" />} />
    <Route path="/materials_view.html" element={<MaterialView />} />
    <Route path="/testlist.html" element={<BatchItems kind="tests" />} />
    <Route path="/test_ui.html" element={<TestPage />} />
    <Route path="/results.html" element={<ResultPage />} />
    <Route path="/ClassDetails.html" element={<ClassDetails />} />
    <Route path="/classDetails.html" element={<ClassDetails />} />
    <Route path="/enroll.html" element={<EnrollPage />} />
    <Route path="/create-batch.html" element={<AdminOnly><AdminForm kind="batch" /></AdminOnly>} />
    <Route path="/create_class.html" element={<AdminOnly><AdminForm kind="class" /></AdminOnly>} />
    <Route path="/upload_material.html" element={<AdminOnly><AdminForm kind="material" /></AdminOnly>} />
    <Route path="/create_test.html" element={<AdminOnly><AdminForm kind="test" /></AdminOnly>} />
    <Route path="/create_notification.html" element={<AdminOnly><AdminForm kind="notification" /></AdminOnly>} />
    <Route path="/create_popup.html" element={<AdminOnly><AdminForm kind="popup" /></AdminOnly>} />
    <Route path="/image_upload.html" element={<AdminOnly><AdminForm kind="images" /></AdminOnly>} />
    <Route path="/view_requests.html" element={<AdminOnly><AdminDataPage kind="requests" /></AdminOnly>} />
    <Route path="/status_updation.html" element={<AdminOnly><AdminDataPage kind="enrollments" /></AdminOnly>} />
    <Route path="/delete_notification.html" element={<AdminOnly><AdminDataPage kind="notifications" /></AdminOnly>} />
    <Route path="/grant_access.html" element={<AdminOnly><GrantAccessPage /></AdminOnly>} />
    <Route path="/revoke_access.html" element={<AdminOnly><RevokeAccessPage /></AdminOnly>} />
    <Route path="/delete_class.html" element={<AdminOnly><DeleteClassPage /></AdminOnly>} />
    <Route path="/edit_test.html" element={<AdminOnly><EditTestPage /></AdminOnly>} />
    <Route path="/notifications.html" element={<PublicNotifications />} />
    <Route path="*" element={<Navigate to="/home.html" replace />} />
  </Routes>;
}

export default function App() {
  return <RouteTable />;
}
