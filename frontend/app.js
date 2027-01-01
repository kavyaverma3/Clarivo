(() => {
  "use strict";

  // Override this value at deployment time if the API is hosted elsewhere.
  const API_BASE_URL = window.CLARIVO_API_BASE_URL || "http://127.0.0.1:8000";
  // The backend's local model can take up to 300 seconds; leave a small buffer.
  const ANALYSIS_TIMEOUT_MS = 310_000;
  const SAMPLE_REQUEST = "Build me a modern website for my business quickly.";
  const PROJECTS_KEY = "clarivo.projects";
  const PROJECT_META_KEY = "clarivo.project-draft";
  const requestTemplates = {
    website: { title: "Website project", message: "I need a new website for my business. It should look modern and work well on phones. Please include the main pages, a contact form, and a way for me to update the content. I hope to launch next month. Could you send me a quote?" },
    branding: { title: "Brand identity", message: "I’m launching a new coffee brand and need a logo and visual identity. I like warm, minimal designs. Please include a few logo options, colors, and fonts for packaging and social media. Could you tell me what is included and the price?" },
    writing: { title: "Website copy", message: "I need copy for a five-page website. The tone should feel clear, friendly, and confident. I can send notes but don’t have a full brief yet. I’d like it finished in about three weeks. Could you help with research and revisions?" },
    social: { title: "Social launch campaign", message: "We need social content for a product launch. Please plan posts for Instagram and LinkedIn for about a month. We can share product information but need help with writing and visuals. We haven’t decided the number of posts or approval process. Could you propose a package?" },
  };
  const loadingPhrases = [
    "Jelly is sorting the details…",
    "Jelly is checking what still needs a follow-up…",
    "Jelly is putting your brief together…",
  ];

  const form = document.querySelector("#analysisForm");
  const messageField = document.querySelector("#clientMessage");
  const analyzeButton = document.querySelector("#analyzeButton");
  const loadingState = document.querySelector("#loadingState");
  const loadingText = document.querySelector("#loadingText");
  const errorState = document.querySelector("#errorState");
  const errorMessage = document.querySelector("#errorMessage");
  const results = document.querySelector("#results");
  const validationMessage = document.querySelector("#validationMessage");
  const characterCount = document.querySelector("#characterCount");
  const signInScreen = document.querySelector("#signInScreen");
  const signInForm = document.querySelector("#signInForm");
  const signInEmail = document.querySelector("#signInEmail");
  const signInButton = document.querySelector("#signInButton");
  const signInError = document.querySelector("#signInError");
  const appLoading = document.querySelector("#appLoading");
  const appShell = document.querySelector("#appShell");
  const dashboardJelly = document.querySelector("#dashboardJelly");
  const projectTitleField = document.querySelector("#projectTitle");
  const clientNameField = document.querySelector("#clientName");
  const projectDeadlineField = document.querySelector("#projectDeadline");
  const projectBudgetField = document.querySelector("#projectBudget");
  let analysisController = null;
  let projectSaveTimer = null;
  let requestOpenTimer = null;
  let lastAnalysisSource = "";
  let lastAnalysisPayload = null;
  let activeProjectId = null;

  function scrollBehavior() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  }

  const store = {
    read(key, fallback = "") {
      try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
    },
    write(key, value) {
      try { localStorage.setItem(key, value); } catch { /* Keep the current page usable when storage is blocked. */ }
    },
  };
  const profile = {
    name: store.read("clarivo.profile.name", "Harsh"),
    role: store.read("clarivo.profile.role", ""),
  };

  function initialsFor(name) {
    return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join("") || "H";
  }

  function applyProfile() {
    document.querySelector("#dashboardName").textContent = profile.name;
    document.querySelector("#profilePageAvatar").textContent = initialsFor(profile.name);
    document.querySelector("#sidebarProfileName").textContent = profile.name;
    document.querySelector("#sidebarProfileRole").textContent = profile.role || "Your workspace";
    document.querySelector("#sidebarProfileAvatar").textContent = initialsFor(profile.name);
    document.querySelector("#profileNameInput").value = profile.name;
    document.querySelector("#profileRoleInput").value = profile.role;
  }

  const pageTitles = { overview: "Overview", analysis: "New review", projects: "Projects", settings: "Settings" };
  function showAppPage(pageName, { scroll = true } = {}) {
    const selected = pageTitles[pageName] ? pageName : "overview";
    document.querySelectorAll("[data-app-page]").forEach((page) => { page.hidden = page.dataset.appPage !== selected; });
    document.querySelectorAll(".sidebar-navigation .side-nav-link").forEach((button) => {
      const target = button.dataset.pageTarget || (button.id === "sideNewAnalysis" ? "analysis" : "");
      const isCurrent = target === selected;
      button.classList.toggle("active", isCurrent);
      if (isCurrent) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    document.querySelector("#breadcrumbCurrent").textContent = pageTitles[selected];
    document.title = `Clarivo — ${pageTitles[selected]}`;
    if (scroll) window.scrollTo({ top: 0, behavior: scrollBehavior() });
  }

  function cancelAnalysis() {
    const pendingAnalysis = analysisController;
    analysisController = null;
    pendingAnalysis?.abort();
    loadingState.hidden = true;
    document.body.classList.remove("is-analyzing");
    setBusy(false);
  }

  function startNewReview() {
    cancelAnalysis();
    window.clearTimeout(projectSaveTimer);
    if (requestOpenTimer !== null) window.clearTimeout(requestOpenTimer);
    requestOpenTimer = null;
    activeProjectId = null;
    lastAnalysisPayload = null;
    lastAnalysisSource = "";
    messageField.value = "";
    document.querySelector("#requestTemplate").value = "";
    document.querySelector("#projectSaveFeedback").textContent = "";
    document.querySelector("#copyFeedback").textContent = "";
    document.querySelector("#questionsFeedback").textContent = "";
    errorState.hidden = true;
    validationMessage.hidden = true;
    loadingState.hidden = true;
    document.body.classList.remove("is-analyzing");
    setBusy(false);
    results.hidden = true;
    document.querySelector("#requestLaunchGate").hidden = false;
    document.querySelector("#requestOpenLoading").hidden = true;
    document.querySelector("#requestWorkspace").hidden = true;
    setProjectMeta({});
    store.write(PROJECT_META_KEY, "{}");
    updateCharacterCount();
    showAppPage("analysis");
    window.setTimeout(() => document.querySelector("#jellyRequestButton").focus({ preventScroll: true }), 200);
  }

  function savePreference(key, value) {
    store.write(`clarivo.appearance.${key}`, value);
  }

  function applyAppearance() {
    const selectedTheme = store.read("clarivo.appearance.theme", "deep-ocean");
    const motion = store.read("clarivo.appearance.motion", "calm");
    const size = Number(store.read("clarivo.appearance.size", "100"));
    const glow = Number(store.read("clarivo.appearance.glow", "50"));
    const safeTheme = ["deep-ocean", "blue-lagoon", "moonlit-tide", "sage-aurora", "rosewood-dusk", "eucalyptus-mist", "lavender-fog", "amber-hearth", "terracotta-evening", "plum-garden", "paper-white", "true-dark"].includes(selectedTheme) ? selectedTheme : "deep-ocean";
    const safeMotion = ["calm", "lively"].includes(motion) ? motion : "calm";
    const safeSize = [80, 90, 100, 110, 120].includes(size) ? size : 100;
    const safeGlow = Math.min(80, Math.max(20, Number.isFinite(glow) ? glow : 50));
    const glowLabel = safeGlow < 36 ? "Soft" : safeGlow > 65 ? "Bright" : "Balanced";

    document.documentElement.dataset.theme = safeTheme;
    document.documentElement.dataset.jellyMotion = safeMotion;
    document.documentElement.dataset.jellyGlow = glowLabel.toLowerCase();
    document.documentElement.style.setProperty("--jelly-scale", String(safeSize / 100));
    document.querySelectorAll('input[name="theme"]').forEach((radio) => { radio.checked = radio.value === safeTheme; });
    document.querySelector("#jellyMotion").value = safeMotion;
    document.querySelector("#jellySize").value = String(safeSize);
    document.querySelector("#jellyGlow").value = String(safeGlow);
    document.querySelector("#jellySizeValue").textContent = `${safeSize}%`;
    document.querySelector("#jellyGlowValue").textContent = glowLabel;
  }

  function persistAppearanceFromControls() {
    const selectedTheme = document.querySelector('input[name="theme"]:checked')?.value || "deep-ocean";
    const motion = document.querySelector("#jellyMotion").value;
    const size = document.querySelector("#jellySize").value;
    const glow = document.querySelector("#jellyGlow").value;
    savePreference("theme", selectedTheme);
    savePreference("motion", motion);
    savePreference("size", size);
    savePreference("glow", glow);
    applyAppearance();
    document.querySelector("#appearanceFeedback").textContent = "Appearance saved on this device.";
  }

  const textNode = (tagName, className, text) => {
    const node = document.createElement(tagName);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  };

  function readProjects() {
    try {
      const saved = JSON.parse(store.read(PROJECTS_KEY, "[]"));
      return Array.isArray(saved) ? saved : [];
    } catch { return []; }
  }

  function saveProjects(projects) {
    store.write(PROJECTS_KEY, JSON.stringify(projects.slice(0, 8)));
  }

  function readProjectMeta() {
    try {
      const saved = JSON.parse(store.read(PROJECT_META_KEY, "{}"));
      return saved && typeof saved === "object" ? saved : {};
    } catch { return {}; }
  }

  function currentProjectMeta() {
    return {
      title: projectTitleField.value.trim(),
      client: clientNameField.value.trim(),
      deadline: projectDeadlineField.value,
      budget: projectBudgetField.value.trim(),
    };
  }

  // Use only an explicit "product for ..." phrase from the client request.
  function projectContext(source, analysis) {
    const products = /\b(website|web site|mobile app|web app|landing page|brochure|brand identity|logo)\s+for\s+(my|our|the|a|an)\s+([a-z][a-z0-9'’-]*(?:\s+[a-z][a-z0-9'’-]*){0,4})/gi;
    const stop = /^(with|and|or|that|which|to|by|in|on|so|as|who|please|soon|quickly|including|needs?|is|will|should)$/i;
    for (const match of String(source || "").matchAll(products)) {
      const product = match[1].toLowerCase().replace("web site", "website");
      // When analysis exists, only use a product supported by a confirmed item.
      if (analysis && !listOrEmpty(analysis.confirmed).some((item) =>
        typeof item?.evidence === "string" && item.evidence.toLowerCase().includes(match[1].toLowerCase())
      )) continue;
      const words = match[3].trim().split(/\s+/);
      const stopIndex = words.findIndex((word) => stop.test(word));
      const context = (stopIndex < 0 ? words : words.slice(0, stopIndex)).join(" ");
      if (!context) continue;
      const article = /^(my|our)$/i.test(match[2]) ? (/^[aeiou]/i.test(context) ? "an" : "a") : match[2].toLowerCase();
      const titleContext = context.replace(/\s+(business|company)$/i, "");
      const generic = /^(business|company|project|team|client)$/i.test(titleContext);
      const title = generic ? "" : titleContext.split(/\s+/).map((word) =>
        word[0].toUpperCase() + word.slice(1).toLowerCase()
      ).join(" ") + " " + product.split(" ").map((word) => word[0].toUpperCase() + word.slice(1)).join(" ");
      return { product, overview: product[0].toUpperCase() + product.slice(1) + " for " + article + " " + context, title };
    }
    return null;
  }

  function projectTitle(title, source, analysis) {
    const explicit = String(title || "").trim();
    if (explicit && !/^untitled project$/i.test(explicit)) return explicit;
    return projectContext(source, analysis)?.title || "New Project";
  }

  function contextualAnalysis(analysis, source) {
    const context = projectContext(source, analysis);
    const bakery = /\bbakery\b/i.test(source);
    const oldLabel = /^bakery business details$/i;
    const relabel = (value) => typeof value === "string" && bakery && oldLabel.test(value.trim())
      ? "Specific bakery details" : value;
    const brief = analysis.draft_brief;
    const overview = brief.project_overview.split(";").map((part) => {
      const trimmed = part.trim();
      return context && trimmed.toLowerCase() === context.product ? part.replace(trimmed, context.overview) : part;
    }).join(";");
    return {
      ...analysis,
      missing: analysis.missing.map((item) => ({ ...item, requirement: relabel(item?.requirement) })),
      questions: analysis.questions.map((item) => {
        if (!item || !bakery) return item;
        const related = relabel(item.related_requirement);
        const question = typeof item.question === "string" && related !== item.related_requirement
          ? item.question.replace(/bakery business details/gi, "specific bakery details")
            .replace(/bakery business/gi, "bakery")
          : item.question;
        return { ...item, related_requirement: related, question };
      }),
      draft_brief: { ...brief, project_overview: overview, pending_decisions: brief.pending_decisions.map(relabel) },
    };
  }

  function setProjectMeta(meta = {}) {
    projectTitleField.value = meta.title || "";
    clientNameField.value = meta.client || "";
    projectDeadlineField.value = meta.deadline || "";
    projectBudgetField.value = meta.budget || "";
    updateProjectSummary();
  }

  function makeProjectId() {
    return `project-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function formatDate(dateValue) {
    if (!dateValue) return "";
    const date = new Date(`${dateValue}T12:00:00`);
    return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(date);
  }

  function updateProjectSummary() {
    const summaryTitle = document.querySelector("#resultsProjectTitle");
    const summaryMeta = document.querySelector("#resultsProjectMeta");
    if (!summaryTitle || !summaryMeta) return;
    const meta = currentProjectMeta();
    summaryTitle.textContent = projectTitle(meta.title, messageField.value, lastAnalysisPayload?.analysis);
    const details = [meta.client, meta.deadline ? `Due ${formatDate(meta.deadline)}` : "", meta.budget].filter(Boolean);
    summaryMeta.textContent = details.join(" · ") || "Add client, target date, or budget details above.";
  }

  function renderRecentProjects() {
    const list = document.querySelector("#recentProjectsList");
    const empty = document.querySelector("#recentProjectsEmpty");
    const count = document.querySelector("#recentProjectCount");
    const projects = readProjects();
    list.replaceChildren();
    empty.hidden = projects.length > 0;
    count.textContent = `${projects.length} saved`;
    if (!projects.length) {
      list.append(empty);
      return;
    }

    projects.forEach((project) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.className = "recent-project-open";
      button.type = "button";
      const title = projectTitle(project.title, project.source, project.payload?.analysis);
      button.setAttribute("aria-label", "Reopen " + title);
      const copy = document.createElement("span");
      copy.className = "recent-project-copy";
      copy.append(textNode("strong", "", title));
      const updateDate = project.updatedAt ? new Date(project.updatedAt) : null;
      const dateLabel = updateDate && !Number.isNaN(updateDate.getTime()) ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(updateDate) : "";
      const clientLine = [project.client || "No client", project.payload ? "Reviewed" : "Draft", dateLabel].filter(Boolean).join(" · ");
      copy.append(textNode("small", "", clientLine));
      button.append(copy, textNode("span", "recent-project-arrow", "↗"));
      button.addEventListener("click", () => openSavedProject(project.id));
      item.append(button);
      list.append(item);
    });
  }

  function persistProjectMeta() {
    const meta = currentProjectMeta();
    store.write(PROJECT_META_KEY, JSON.stringify(meta));
    updateProjectSummary();
    if (activeProjectId && lastAnalysisPayload) scheduleSaveCurrentProject();
  }

  function updateCharacterCount() {
    const count = messageField.value.length;
    characterCount.textContent = `${count.toLocaleString()} ${count === 1 ? "character" : "characters"}`;
  }

  function setBusy(isBusy) {
    analyzeButton.disabled = isBusy;
    messageField.readOnly = isBusy;
    document.querySelector("#requestTemplate").disabled = isBusy;
    document.querySelector("#loadExample").disabled = isBusy;
    analyzeButton.querySelector("span:first-child").textContent = isBusy ? "Jelly is on it…" : "Make this make sense";
  }

  function showFailure(message, title = "We couldn’t reach the analysis service") {
    document.querySelector("#errorTitle").textContent = title;
    errorMessage.textContent = message;
    errorState.hidden = false;
    errorState.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" });
  }

  function listOrEmpty(value) {
    return Array.isArray(value) ? value : [];
  }

  function renderRequirementList(listId, emptyId, items, kind) {
    const list = document.querySelector(`#${listId}`);
    const empty = document.querySelector(`#${emptyId}`);
    list.replaceChildren();

    const safeItems = listOrEmpty(items);
    document.querySelector(`#${listId.replace("List", "Count")}`).textContent = String(safeItems.length);
    empty.hidden = safeItems.length > 0;

    safeItems.forEach((item) => {
      const row = textNode("li", "requirement-item");
      row.append(textNode("h4", "", item?.requirement || "Requirement details not provided"));

      if (kind !== "missing") {
        if (item?.evidence) {
          row.append(textNode("blockquote", "", `“${item.evidence}”`));
          const sourceButton = textNode("button", "evidence-link", "View in original request ↗");
          sourceButton.type = "button";
          sourceButton.addEventListener("click", () => highlightEvidence(item.evidence));
          row.append(sourceButton);
        } else {
          row.append(textNode("p", "requirement-note", "No evidence phrase was returned for this item."));
        }
      }

      if (kind === "unclear" && item?.issue) {
        row.append(textNode("p", "requirement-note", item.issue));
      }
      if (kind === "missing" && item?.reason) {
        row.append(textNode("p", "requirement-note", item.reason));
      }
      list.append(row);
    });
  }

  function uniqueQuestions(questions) {
    const seen = new Set();
    return listOrEmpty(questions).filter((item) => {
      const question = typeof item?.question === "string" ? item.question.trim() : "";
      const key = question.replace(/\s+/g, " ").toLocaleLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function highlightEvidence(evidence) {
    const source = lastAnalysisSource;
    const sourceMessage = document.querySelector("#sourceMessage");
    const feedback = document.querySelector("#sourceEvidenceFeedback");
    const phrase = String(evidence || "");
    let start = source.indexOf(phrase);
    if (start < 0) start = source.toLowerCase().indexOf(phrase.toLowerCase());
    if (start < 0) {
      feedback.textContent = "That exact phrase wasn’t found in the original message.";
      return;
    }

    const exactEvidence = source.slice(start, start + phrase.length);
    const highlight = textNode("mark", "evidence-highlight", exactEvidence);
    highlight.tabIndex = -1;
    sourceMessage.replaceChildren(
      document.createTextNode(source.slice(0, start)),
      highlight,
      document.createTextNode(source.slice(start + exactEvidence.length)),
    );
    document.querySelector(".source-accordion").open = true;
    feedback.textContent = "Evidence highlighted in the original request.";
    sourceMessage.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
    highlight.focus({ preventScroll: true });
  }

  function renderQuestions(questions) {
    const list = document.querySelector("#questionsList");
    const empty = document.querySelector("#questionsEmpty");
    list.replaceChildren();
    const items = uniqueQuestions(questions);
    empty.hidden = items.length > 0;

    items.forEach((item, index) => {
      const row = textNode("li", "question-item");
      row.append(textNode("span", "question-number", String(index + 1).padStart(2, "0")));
      const content = document.createElement("div");
      content.append(textNode("p", "", item?.question || "Question text not provided"));
      const meta = textNode("span", "question-meta");
      if (item?.priority) meta.append(textNode("span", "priority-tag", item.priority));
      if (item?.related_requirement) meta.append(document.createTextNode(`About: ${item.related_requirement}`));
      if (meta.childNodes.length) content.append(meta);
      row.append(content);
      list.append(row);
    });
  }

  function humanizeStatus(status) {
    const labels = {
      confirmed: "Client mentioned",
      needs_clarification: "Needs clarification",
    };
    return labels[status] || String(status || "Status not provided").replaceAll("_", " ");
  }

  function renderDeliverables(deliverables) {
    const list = document.querySelector("#deliverablesList");
    const empty = document.querySelector("#deliverablesEmpty");
    list.replaceChildren();
    const items = listOrEmpty(deliverables);
    empty.hidden = items.length > 0;

    items.forEach((item, index) => {
      const row = textNode("li", "deliverable-item");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.id = `deliverable-${index}`;
      checkbox.setAttribute("aria-label", `Mark ${item?.item || "deliverable"} complete`);
      row.append(checkbox);
      const label = textNode("label", "deliverable-copy", item?.item || "Deliverable details not provided");
      label.htmlFor = checkbox.id;
      row.append(label);
      row.append(textNode("span", "deliverable-status", humanizeStatus(item?.status)));
      list.append(row);
    });
  }

  function readinessLabel(status) {
    const labels = {
      ready_for_discussion: "Ready for discussion",
      clarification_required: "Clarification required",
      not_ready_for_commitment: "Not ready for commitment",
    };
    return labels[status] || "Status not provided";
  }

  function updateReviewProgress(analysis) {
    const confirmed = listOrEmpty(analysis.confirmed).length;
    const unclear = listOrEmpty(analysis.unclear).length;
    const missing = listOrEmpty(analysis.missing).length;
    const total = confirmed + unclear + missing;
    const percent = total ? Math.round((confirmed / total) * 100) : 0;
    const track = document.querySelector(".progress-track");
    document.querySelector("#progressFill").style.width = `${percent}%`;
    track.setAttribute("aria-valuemax", String(total || 1));
    track.setAttribute("aria-valuenow", String(confirmed));
    document.querySelector("#progressLabel").textContent = total ? `${confirmed} of ${total} details confirmed` : "No details returned";
    document.querySelector("#progressSummary").textContent = total
      ? `${confirmed} of ${total} details are confirmed. ${unclear + missing} still need a question or a decision.`
      : "The analysis returned no classified details. Review the brief and ask for more context.";
  }

  function updateNextAction(analysis) {
    const questions = listOrEmpty(analysis.questions);
    const unclear = listOrEmpty(analysis.unclear);
    const missing = listOrEmpty(analysis.missing);
    const deliverables = listOrEmpty(analysis.deliverables);
    let title = "Review and shape the brief";
    let text = "Check the draft and deliverables before you share a quote.";

    if (questions.length) {
      const first = questions[0] || {};
      title = first.related_requirement ? `Ask about ${first.related_requirement}` : "Send the first clarification question";
      text = first.question || "Start with the highest priority open question.";
    } else if (unclear.length) {
      title = `Clarify ${unclear[0]?.requirement || "an open requirement"}`;
      text = unclear[0]?.issue || "Confirm what the client means before setting the scope.";
    } else if (missing.length) {
      title = "Fill in a missing detail";
      text = `Ask the client about ${missing[0]?.requirement || "the missing project information"}.`;
    } else if (deliverables.length) {
      title = "Review the deliverables checklist";
      text = "Mark what is agreed, then check the draft brief before sharing it.";
    }

    document.querySelector("#nextActionTitle").textContent = title;
    document.querySelector("#nextActionText").textContent = text;
  }

  function saveCurrentProject() {
    if (!lastAnalysisPayload || !lastAnalysisSource) return;
    activeProjectId ||= makeProjectId();
    const meta = currentProjectMeta();
    const existing = readProjects().filter((project) => project.id !== activeProjectId);
    const readiness = lastAnalysisPayload.analysis?.readiness || {};
    const deliverables = [...document.querySelectorAll("#deliverablesList .deliverable-item input")];
    const project = {
      id: activeProjectId,
      title: projectTitle(meta.title, lastAnalysisSource, lastAnalysisPayload.analysis),
      client: meta.client,
      deadline: meta.deadline,
      budget: meta.budget,
      source: lastAnalysisSource,
      payload: lastAnalysisPayload,
      draft: {
        overview: document.querySelector("#briefOverview").value,
        scope: document.querySelector("#briefScope").value,
        pending: document.querySelector("#briefPending").value,
        deliverables: deliverables.map((checkbox) => checkbox.checked),
      },
      status: readinessLabel(readiness.status),
      updatedAt: new Date().toISOString(),
    };
    saveProjects([project, ...existing]);
    document.querySelector("#savedIndicator").classList.add("is-saved");
    renderRecentProjects();
  }

  function scheduleSaveCurrentProject() {
    window.clearTimeout(projectSaveTimer);
    projectSaveTimer = window.setTimeout(saveCurrentProject, 300);
  }

  function saveDraftProject() {
    const source = messageField.value;
    const meta = currentProjectMeta();
    if (!source.trim() && !meta.title && !meta.client) {
      document.querySelector("#projectSaveFeedback").textContent = "Add a project title, client, or request before saving a draft.";
      return;
    }
    if (lastAnalysisPayload && source !== lastAnalysisSource) activeProjectId = null;
    activeProjectId ||= makeProjectId();
    const hasCurrentAnalysis = Boolean(lastAnalysisPayload && source === lastAnalysisSource);
    const deliverables = hasCurrentAnalysis ? [...document.querySelectorAll("#deliverablesList .deliverable-item input")].map((checkbox) => checkbox.checked) : [];
    const existing = readProjects().filter((project) => project.id !== activeProjectId);
    const project = {
      id: activeProjectId,
      ...meta,
      title: projectTitle(meta.title, source, hasCurrentAnalysis ? lastAnalysisPayload.analysis : undefined),
      source,
      payload: hasCurrentAnalysis ? lastAnalysisPayload : null,
      draft: hasCurrentAnalysis ? {
        overview: document.querySelector("#briefOverview").value,
        scope: document.querySelector("#briefScope").value,
        pending: document.querySelector("#briefPending").value,
        deliverables,
      } : null,
      status: hasCurrentAnalysis ? readinessLabel(lastAnalysisPayload.analysis?.readiness?.status) : "Draft",
      updatedAt: new Date().toISOString(),
    };
    saveProjects([project, ...existing]);
    if (!hasCurrentAnalysis) {
      lastAnalysisPayload = null;
      lastAnalysisSource = "";
    }
    document.querySelector("#projectSaveFeedback").textContent = "Draft saved. It’s on this device.";
    renderRecentProjects();
  }

  function openSavedProject(projectId) {
    const project = readProjects().find((item) => item.id === projectId);
    if (!project) return;
    cancelAnalysis();
    window.clearTimeout(projectSaveTimer);
    if (requestOpenTimer !== null) window.clearTimeout(requestOpenTimer);
    requestOpenTimer = null;
    document.querySelector("#requestLaunchGate").hidden = true;
    document.querySelector("#requestOpenLoading").hidden = true;
    document.querySelector("#requestWorkspace").hidden = false;
    activeProjectId = project.id;
    setProjectMeta(project);
    messageField.value = project.source || "";
    updateCharacterCount();
    updateProjectSummary();
    errorState.hidden = true;
    validationMessage.hidden = true;
    document.querySelector("#projectSaveFeedback").textContent = "";
    if (project.payload && project.source) {
      renderResults(project.payload, project.source, { scroll: false });
    } else {
      lastAnalysisPayload = null;
      lastAnalysisSource = "";
      results.hidden = true;
    }
    if (project.draft) {
      document.querySelector("#briefOverview").value = project.draft.overview || "";
      document.querySelector("#briefScope").value = project.draft.scope || "";
      document.querySelector("#briefPending").value = project.draft.pending || "";
      [...document.querySelectorAll("#deliverablesList .deliverable-item input")].forEach((checkbox, index) => {
        checkbox.checked = Boolean(project.draft.deliverables?.[index]);
      });
    }
    document.querySelector("#copyFeedback").textContent = "";
    document.querySelector("#questionsFeedback").textContent = "";
    showAppPage("analysis", { scroll: false });
    document.querySelector(project.payload ? "#results" : "#analysisForm").scrollIntoView({ behavior: scrollBehavior(), block: "start" });
  }

  function renderResults(payload, source, { scroll = true } = {}) {
    let analysis = payload?.analysis;
    if (!analysis || typeof analysis !== "object") {
      throw new Error("The API response is missing the analysis object described in the contract.");
    }

    const requiredLists = ["confirmed", "unclear", "missing", "questions", "deliverables"];
    const invalidList = requiredLists.find((field) => !Array.isArray(analysis[field]));
    if (invalidList) {
      throw new Error(`The analysis response is missing a valid “${invalidList}” list. Please retry or check the API response.`);
    }
    if (!analysis.readiness || typeof analysis.readiness !== "object" || Array.isArray(analysis.readiness)) {
      throw new Error("The analysis response is missing its readiness status. Please retry or check the API response.");
    }
    if (!analysis.draft_brief || typeof analysis.draft_brief !== "object" || Array.isArray(analysis.draft_brief)) {
      throw new Error("The analysis response is missing the editable project brief. Please retry or check the API response.");
    }
    if (
      typeof analysis.draft_brief.project_overview !== "string"
      || !Array.isArray(analysis.draft_brief.scope)
      || !analysis.draft_brief.scope.every((item) => typeof item === "string")
      || !Array.isArray(analysis.draft_brief.pending_decisions)
      || !analysis.draft_brief.pending_decisions.every((item) => typeof item === "string")
    ) {
      throw new Error("The analysis response has an invalid project brief. Please retry or check the API response.");
    }

    for (const section of ["confirmed", "unclear"]) {
      const unsupportedItem = analysis[section].find((item) => (
        !item || typeof item.requirement !== "string" || !item.requirement.trim()
        || typeof item.evidence !== "string" || !item.evidence || !source.includes(item.evidence)
      ));
      if (unsupportedItem) {
        throw new Error("The analysis returned a requirement without exact evidence from the client message. Please retry before using this brief.");
      }
    }

    analysis = contextualAnalysis(analysis, source);
    lastAnalysisPayload = { ...payload, analysis };
    lastAnalysisSource = source;
    document.querySelector("#sourceMessage").textContent = source;
    document.querySelector("#sourceEvidenceFeedback").textContent = "";
    renderRequirementList("confirmedList", "confirmedEmpty", analysis.confirmed, "confirmed");
    renderRequirementList("unclearList", "unclearEmpty", analysis.unclear, "unclear");
    renderRequirementList("missingList", "missingEmpty", analysis.missing, "missing");
    renderQuestions(analysis.questions);
    renderDeliverables(analysis.deliverables);

    const readiness = analysis.readiness || {};
    const readinessCard = document.querySelector("#readinessCard");
    readinessCard.dataset.status = readiness.status || "";
    document.querySelector("#readinessStatus").textContent = readinessLabel(readiness.status);
    document.querySelector("#readinessReason").textContent = readiness.reason || "No readiness explanation was returned.";

    const brief = analysis.draft_brief || {};
    document.querySelector("#briefOverview").value = brief.project_overview || "";
    document.querySelector("#briefScope").value = listOrEmpty(brief.scope).join("\n");
    document.querySelector("#briefPending").value = listOrEmpty(brief.pending_decisions).join("\n");
    document.querySelector("#copyFeedback").textContent = "";
    document.querySelector("#questionsFeedback").textContent = "";
    document.querySelector("#copyQuestionsButton").disabled = !listOrEmpty(analysis.questions).length;
    updateReviewProgress(analysis);
    updateNextAction(analysis);
    updateProjectSummary();

    results.hidden = false;
    if (scroll) {
      document.querySelector("#resultsTitle").focus({ preventScroll: true });
      results.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
    }
  }

  function splitLines(value) {
    return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  }

  function buildFinalBrief() {
    const meta = currentProjectMeta();
    const lines = [
      "CLARIVO — PROJECT BRIEF",
      "",
      "PROJECT DETAILS",
      `Project: ${projectTitle(meta.title, lastAnalysisSource, lastAnalysisPayload?.analysis)}`,
      `Client: ${meta.client || "Not specified"}`,
      `Target date: ${formatDate(meta.deadline) || "Not specified"}`,
      `Budget estimate: ${meta.budget || "Not specified"}`,
      "",
      "PROJECT OVERVIEW",
      document.querySelector("#briefOverview").value.trim() || "(Not specified)",
      "",
      "SCOPE",
      ...splitLines(document.querySelector("#briefScope").value).map((item) => `- ${item}`),
      "",
      "PENDING DECISIONS",
      ...splitLines(document.querySelector("#briefPending").value).map((item) => `- ${item}`),
      "",
      "DELIVERABLES",
    ];

    const deliverableRows = [...document.querySelectorAll("#deliverablesList .deliverable-item")];
    if (deliverableRows.length) {
      deliverableRows.forEach((row) => {
        const checkbox = row.querySelector("input");
        const item = row.querySelector(".deliverable-copy").textContent;
        const status = row.querySelector(".deliverable-status").textContent;
        lines.push(`- [${checkbox.checked ? "x" : " "}] ${item} — ${status}`);
      });
    } else {
      lines.push("- (No deliverables returned)");
    }

    const readiness = document.querySelector("#readinessStatus").textContent;
    const reason = document.querySelector("#readinessReason").textContent;
    lines.push("", "READINESS", readiness, reason, "", "ORIGINAL CLIENT MESSAGE", lastAnalysisSource);
    return lines.join("\n");
  }

  async function copyFinalBrief() {
    const feedback = document.querySelector("#copyFeedback");
    try {
      await navigator.clipboard.writeText(buildFinalBrief());
      feedback.textContent = "Brief copied. Your edits are in.";
    } catch {
      feedback.textContent = "Clipboard access is unavailable here. Try the app on localhost or HTTPS.";
    }
  }

  async function copyClientQuestions() {
    const questions = uniqueQuestions(lastAnalysisPayload?.analysis?.questions);
    if (!questions.length) return;
    const greeting = clientNameField.value.trim() ? `Hi ${clientNameField.value.trim()},` : "Hi,";
    const lines = [greeting, "", "Before I confirm the scope and quote, could you please clarify:", ""];
    questions.forEach((item, index) => lines.push(`${index + 1}. ${item?.question || "Could you clarify this requirement?"}`));
    lines.push("", "Once I have these details, I can confirm the brief and next steps.");
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      document.querySelector("#questionsFeedback").textContent = "Questions copied. Ready to send.";
    } catch {
      document.querySelector("#questionsFeedback").textContent = "Clipboard access is unavailable here. Try the app on localhost or HTTPS.";
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const originalMessage = messageField.value;
    if (!originalMessage.trim()) {
      validationMessage.textContent = "Paste the client’s message before asking Jelly to review it.";
      validationMessage.hidden = false;
      messageField.setAttribute("aria-invalid", "true");
      messageField.focus();
      return;
    }

    validationMessage.hidden = true;
    validationMessage.textContent = "";
    messageField.removeAttribute("aria-invalid");
    errorState.hidden = true;
    results.hidden = true;
    document.body.classList.add("is-analyzing");
    loadingState.hidden = false;
    loadingText.textContent = loadingPhrases[0];
    setBusy(true);
    const phraseTimer = window.setInterval(() => {
      const current = loadingPhrases.indexOf(loadingText.textContent);
      loadingText.textContent = loadingPhrases[(current + 1) % loadingPhrases.length];
    }, 2200);
    const controller = new AbortController();
    analysisController = controller;
    let timedOut = false;
    const timeoutTimer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, ANALYSIS_TIMEOUT_MS);
    let responseReceived = false;

    try {
      const response = await fetch(`${API_BASE_URL}/api/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_message: originalMessage }),
        signal: controller.signal,
      });
      responseReceived = true;

      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new Error(`The analysis service returned an unreadable response (HTTP ${response.status}).`);
      }

      if (!response.ok || payload?.status !== "success") {
        throw new Error(payload?.message || (typeof payload?.detail === "string" ? payload.detail : "") || `The analysis service returned HTTP ${response.status}.`);
      }
      renderResults(payload, originalMessage);
      saveCurrentProject();
    } catch (error) {
      if (analysisController !== controller) return;
      if (error?.name === "AbortError") {
        if (timedOut) showFailure("The analysis took too long to respond. Check that the backend and local AI model are running, then try again.", "Analysis timed out");
        return;
      }
      if (error instanceof TypeError && !responseReceived) {
        showFailure("Could not connect to the analysis service. Check that FastAPI is running and that CORS allows this frontend.");
      } else {
        showFailure(error.message || "The request could not be completed. Please try again.", "Analysis didn’t finish");
      }
    } finally {
      window.clearInterval(phraseTimer);
      window.clearTimeout(timeoutTimer);
      if (analysisController === controller) {
        loadingState.hidden = true;
        document.body.classList.remove("is-analyzing");
        setBusy(false);
        analysisController = null;
      }
    }
  });

  messageField.addEventListener("input", () => {
    updateCharacterCount();
    validationMessage.hidden = true;
    validationMessage.textContent = "";
    messageField.removeAttribute("aria-invalid");
    if (lastAnalysisPayload && messageField.value !== lastAnalysisSource) {
      lastAnalysisPayload = null;
      lastAnalysisSource = "";
      activeProjectId = null;
      results.hidden = true;
      document.querySelector("#savedIndicator").classList.remove("is-saved");
      document.querySelector("#copyFeedback").textContent = "";
      document.querySelector("#questionsFeedback").textContent = "";
      document.querySelector("#copyQuestionsButton").disabled = true;
      validationMessage.textContent = "The client message changed. Analyze it again to refresh the review.";
      validationMessage.hidden = false;
    }
    updateProjectSummary();
  });

  document.querySelector("#loadExample").addEventListener("click", () => {
    messageField.value = SAMPLE_REQUEST;
    document.querySelector("#requestTemplate").value = "";
    activeProjectId = null;
    lastAnalysisPayload = null;
    lastAnalysisSource = "";
    results.hidden = true;
    updateCharacterCount();
    validationMessage.hidden = true;
    errorState.hidden = true;
    messageField.focus();
  });
  document.querySelector("#saveProjectDraftButton").addEventListener("click", saveDraftProject);

  document.querySelector("#requestTemplate").addEventListener("change", (event) => {
    const template = requestTemplates[event.target.value];
    if (!template) return;
    messageField.value = template.message;
    if (!projectTitleField.value.trim()) projectTitleField.value = template.title;
    activeProjectId = null;
    lastAnalysisPayload = null;
    lastAnalysisSource = "";
    results.hidden = true;
    updateCharacterCount();
    updateProjectSummary();
    persistProjectMeta();
    validationMessage.hidden = true;
    errorState.hidden = true;
    messageField.focus();
  });

  [projectTitleField, clientNameField, projectDeadlineField, projectBudgetField].forEach((field) => {
    field.addEventListener("input", persistProjectMeta);
    field.addEventListener("change", persistProjectMeta);
  });

  ["briefOverview", "briefScope", "briefPending"].forEach((id) => {
    document.querySelector(`#${id}`).addEventListener("input", scheduleSaveCurrentProject);
  });
  document.querySelector("#deliverablesList").addEventListener("change", scheduleSaveCurrentProject);

  signInForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const email = signInEmail.value.trim();
    if (!email || !signInEmail.checkValidity()) {
      signInError.hidden = false;
      signInEmail.focus();
      return;
    }

    signInError.hidden = true;
    signInButton.disabled = true;
    signInButton.querySelector("span:first-child").textContent = "Getting things ready…";
    document.querySelector("#appLoadingText").textContent = "Getting your workspace ready…";
    appLoading.hidden = false;
    const savedName = store.read("clarivo.profile.name", "");
    if (!savedName) {
      const emailName = email.split("@")[0].replace(/[._-]+/g, " ").replace(/\d+/g, " ").trim();
      profile.name = emailName.split(/\s+/).filter(Boolean).map((part) => part[0].toUpperCase() + part.slice(1)).join(" ") || "Harsh";
      store.write("clarivo.profile.name", profile.name);
    }

    window.setTimeout(() => {
      try { sessionStorage.setItem("clarivo.demo-session", "ready"); } catch { /* Session may be unavailable in private contexts. */ }
      applyProfile();
      signInScreen.hidden = true;
      appShell.hidden = false;
      appLoading.hidden = true;
      signInButton.disabled = false;
      signInButton.querySelector("span:first-child").textContent = "Let’s get into it";
    }, 1350);
  });

  signInEmail.addEventListener("input", () => { signInError.hidden = true; });

  document.querySelector("#profileForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const name = document.querySelector("#profileNameInput").value.trim();
    const role = document.querySelector("#profileRoleInput").value.trim();
    if (!name) {
      document.querySelector("#profileNameInput").focus();
      return;
    }
    profile.name = name;
    profile.role = role;
    store.write("clarivo.profile.name", name);
    store.write("clarivo.profile.role", role);
    applyProfile();
    document.querySelector("#profileFeedback").textContent = "Profile updated.";
  });

  document.querySelectorAll("[data-page-target]").forEach((button) => {
    button.addEventListener("click", () => showAppPage(button.dataset.pageTarget));
  });
  document.querySelectorAll("[data-start-new-review]").forEach((button) => button.addEventListener("click", startNewReview));
  document.querySelector("#jellyRequestButton").addEventListener("click", () => {
    document.querySelector("#requestLaunchGate").hidden = true;
    document.querySelector("#requestOpenLoading").hidden = false;
    requestOpenTimer = window.setTimeout(() => {
      document.querySelector("#requestOpenLoading").hidden = true;
      document.querySelector("#requestWorkspace").hidden = false;
      requestOpenTimer = null;
      window.setTimeout(() => messageField.focus({ preventScroll: true }), 120);
    }, 900);
  });
  document.querySelector("#signOutButton").addEventListener("click", () => {
    if (requestOpenTimer !== null) window.clearTimeout(requestOpenTimer);
    requestOpenTimer = null;
    cancelAnalysis();
    window.clearTimeout(projectSaveTimer);
    try { sessionStorage.removeItem("clarivo.demo-session"); } catch { /* The local preview can still return to sign-in. */ }
    showAppPage("overview", { scroll: false });
    appShell.hidden = true;
    signInScreen.hidden = false;
    signInError.hidden = true;
    signInEmail.value = "";
    messageField.value = "";
    updateCharacterCount();
    validationMessage.hidden = true;
    errorState.hidden = true;
    loadingState.hidden = true;
    results.hidden = true;
    activeProjectId = null;
    lastAnalysisPayload = null;
    lastAnalysisSource = "";
    document.body.classList.remove("is-analyzing");
    signInButton.disabled = false;
    signInButton.querySelector("span:first-child").textContent = "Let’s get into it";
    signInEmail.focus();
  });
  document.querySelectorAll('input[name="theme"]').forEach((radio) => {
    radio.addEventListener("change", persistAppearanceFromControls);
  });
  document.querySelector("#jellyMotion").addEventListener("change", persistAppearanceFromControls);
  document.querySelector("#jellySize").addEventListener("input", persistAppearanceFromControls);
  document.querySelector("#jellyGlow").addEventListener("input", persistAppearanceFromControls);

  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const hasFinePointer = window.matchMedia("(pointer: fine)").matches;
  if (dashboardJelly && !prefersReducedMotion && hasFinePointer) {
    window.addEventListener("pointermove", (event) => {
      if (appShell.hidden) return;
      const x = ((event.clientX / window.innerWidth) - 0.5) * 64;
      const y = ((event.clientY / window.innerHeight) - 0.5) * 44;
      const tilt = ((event.clientX / window.innerWidth) - 0.5) * 5.5;
      dashboardJelly.style.setProperty("--cursor-x", `${x.toFixed(1)}px`);
      dashboardJelly.style.setProperty("--cursor-y", `${y.toFixed(1)}px`);
      dashboardJelly.style.setProperty("--cursor-tilt", `${tilt.toFixed(2)}deg`);
    }, { passive: true });
    window.addEventListener("pointerleave", () => {
      dashboardJelly.style.setProperty("--cursor-x", "0px");
      dashboardJelly.style.setProperty("--cursor-y", "0px");
      dashboardJelly.style.setProperty("--cursor-tilt", "0deg");
    });
  }

  document.querySelector("#retryButton").addEventListener("click", () => form.requestSubmit());
  document.querySelector("#copyBriefButton").addEventListener("click", copyFinalBrief);
  document.querySelector("#copyQuestionsButton").addEventListener("click", copyClientQuestions);
  document.querySelector("#exportBriefButton").addEventListener("click", () => window.print());
  applyProfile();
  applyAppearance();
  showAppPage("overview", { scroll: false });
  setProjectMeta(readProjectMeta());
  renderRecentProjects();
  let hasDemoSession = false;
  try { hasDemoSession = sessionStorage.getItem("clarivo.demo-session") === "ready"; } catch { /* Show the sign-in screen when storage is restricted. */ }
  signInScreen.hidden = hasDemoSession;
  appShell.hidden = !hasDemoSession;
  updateCharacterCount();
})();
