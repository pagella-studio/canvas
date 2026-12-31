function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function asPng(file) {
  if (file.type === "image/png") return file;
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  try {
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0);
    const png = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("无法转换图片");
    return png;
  } finally {
    bitmap.close();
  }
}

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

const SHAPE_DEFINITIONS = [
  {
    id: "rect",
    label: "矩形",
    width: 192,
    height: 112,
    aspectLocked: false,
    textPadding: { top: 0.16, right: 0.12, bottom: 0.16, left: 0.12 },
    anchors: [
      { id: "top", label: "顶部", x: 0.5, y: 0, nx: 0, ny: -1 },
      { id: "right", label: "右侧", x: 1, y: 0.5, nx: 1, ny: 0 },
      { id: "bottom", label: "底部", x: 0.5, y: 1, nx: 0, ny: 1 },
      { id: "left", label: "左侧", x: 0, y: 0.5, nx: -1, ny: 0 },
    ],
    surface: {
      tag: "rect",
      attributes: { x: 0, y: 0, width: 100, height: 100, rx: 4 },
    },
  },
  {
    id: "triangle",
    label: "三角形",
    width: 184,
    height: 152,
    aspectLocked: false,
    textPadding: { top: 0.44, right: 0.2, bottom: 0.08, left: 0.2 },
    anchors: [
      { id: "top", label: "顶部", x: 0.5, y: 0, nx: 0, ny: -1 },
      { id: "bottom-left", label: "左下", x: 0, y: 1, nx: -0.7071, ny: 0.7071 },
      { id: "bottom-right", label: "右下", x: 1, y: 1, nx: 0.7071, ny: 0.7071 },
    ],
    surface: {
      tag: "path",
      attributes: { d: "M 50 0 L 0 100 L 100 100 Z" },
    },
  },
  {
    id: "circle",
    label: "圆形",
    width: 132,
    height: 132,
    aspectLocked: true,
    textPadding: { top: 0.16, right: 0.16, bottom: 0.16, left: 0.16 },
    anchors: [
      { id: "top", label: "顶部", x: 0.5, y: 0, nx: 0, ny: -1 },
      { id: "right", label: "右侧", x: 1, y: 0.5, nx: 1, ny: 0 },
      { id: "bottom", label: "底部", x: 0.5, y: 1, nx: 0, ny: 1 },
      { id: "left", label: "左侧", x: 0, y: 0.5, nx: -1, ny: 0 },
    ],
    surface: {
      tag: "circle",
      attributes: { cx: 50, cy: 50, r: 50 },
    },
  },
];

const SHAPE_BY_ID = new Map(SHAPE_DEFINITIONS.map((definition) => [definition.id, definition]));

const SHAPE_STYLE_FIELDS = [
  { key: "fill", label: "背景色", fallback: "#e0ecff" },
  { key: "stroke", label: "边框色", fallback: "#5c7fa8" },
];

const LAYER_OPERATIONS = [
  { id: "raise", label: "上移一层", direction: 1 },
  { id: "lower", label: "下移一层", direction: -1 },
];

function normalizeHexColor(value, fallback) {
  if (typeof value !== "string") return fallback;
  const color = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(color)) return color;
  if (/^#[0-9a-f]{3}$/.test(color)) {
    return `#${color[1]}${color[1]}${color[2]}${color[2]}${color[3]}${color[3]}`;
  }
  return fallback;
}

function relativeLuminance(color) {
  const channels = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(color.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrastTextColor(fill) {
  const background = relativeLuminance(normalizeHexColor(fill, "#ffffff"));
  const dark = "#171717";
  const darkLuminance = relativeLuminance(dark);
  const lightContrast = 1.05 / (background + 0.05);
  const darkContrast = (background + 0.05) / (darkLuminance + 0.05);
  return lightContrast >= darkContrast ? "#ffffff" : dark;
}

function createShapeSurface(definition, className) {
  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  if (className) svg.setAttribute("class", className);
  const surface = document.createElementNS(SVG_NAMESPACE, definition.surface.tag);
  for (const [name, value] of Object.entries(definition.surface.attributes)) {
    surface.setAttribute(name, String(value));
  }
  svg.append(surface);
  return svg;
}

function layerArrowIcon(direction) {
  const path = direction > 0 ? "M12 19V5m0 0-6 6m6-6 6 6" : "M12 5v14m0 0-6-6m6 6 6-6";
  return `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
}

function createOverview(viewport, nodes, camera, onNavigate, onViewportResize, readThemeToken) {
  // A role=button container avoids native button painting quirks in WebView2:
  // the overview must always show its own canvas surface in every host group.
  const control = element("div", "enhanced-clipboard-overview");
  control.setAttribute("role", "button");
  control.tabIndex = 0;
  control.setAttribute("aria-label", "画布导览");
  let surface = element("canvas");
  surface.setAttribute("aria-hidden", "true");
  control.append(surface);
  let context = surface.getContext("2d");
  let lastOwnerDocument = control.ownerDocument;
  let needsSurfaceRebuild = false;

  const bindSurfaceEvents = (canvasEl) => {
    canvasEl.addEventListener("contextlost", (event) => {
      event.preventDefault();
      needsSurfaceRebuild = true;
      resetSurface = true;
      refresh(true);
    });
  };
  bindSurfaceEvents(surface);

  const rebuildSurface = () => {
    const doc = control.ownerDocument || document;
    const nextSurface = doc.createElement("canvas");
    nextSurface.setAttribute("aria-hidden", "true");
    bindSurfaceEvents(nextSurface);
    surface.replaceWith(nextSurface);
    surface = nextSurface;
    context = surface.getContext("2d");
    lastOwnerDocument = doc;
    needsSurfaceRebuild = false;
    resetSurface = true;
    projection = undefined;
  };
  const sizes = new WeakMap();
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let frame;
  let projection;
  let gesture;
  let pendingCenter;
  let animation;
  let resetSurface = true;
  let viewportSize = { width: viewport.clientWidth, height: viewport.clientHeight };

  function getView() {
    return {
      x: -camera.x / camera.zoom,
      y: -camera.y / camera.zoom,
      width: viewport.clientWidth / camera.zoom,
      height: viewport.clientHeight / camera.zoom,
    };
  }

  function draw(time) {
    const lockedProjection = gesture?.projection ?? animation?.projection;
    if (pendingCenter) {
      const { x, y } = pendingCenter;
      pendingCenter = undefined;
      onNavigate(x, y);
    } else if (animation) {
      const progress = Math.max(0, Math.min(1, (time - animation.start) / 160));
      const eased = 1 - (1 - progress) ** 3;
      onNavigate(
        animation.fromX + (animation.x - animation.fromX) * eased,
        animation.fromY + (animation.y - animation.fromY) * eased,
      );
      if (progress === 1) animation = undefined;
    }

    frame = undefined;
    if (
      needsSurfaceRebuild ||
      control.ownerDocument !== lastOwnerDocument ||
      surface.ownerDocument !== control.ownerDocument ||
      !context ||
      (typeof context.isContextLost === "function" && context.isContextLost())
    ) {
      rebuildSurface();
    }
    const width = surface.clientWidth;
    const height = surface.clientHeight;
    const view = getView();
    if (!context) return;
    if (!width || !height || !view.width || !view.height) {
      projection = undefined;
      animation = undefined;
      if (surface.width !== 0) surface.width = 0;
      if (surface.height !== 0) surface.height = 0;
      resetSurface = true;
      return;
    }

    const ratio = window.devicePixelRatio || 1;
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (resetSurface || surface.width !== pixelWidth || surface.height !== pixelHeight) {
      // Reassigning the backing store also recovers the canvas layer when the
      // plugin host moves between tab groups in WebView2.
      surface.width = pixelWidth;
      surface.height = pixelHeight;
      resetSurface = false;
    }
    context.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
    context.clearRect(0, 0, width, height);

    let left = view.x, top = view.y, right = view.x + view.width, bottom = view.y + view.height;
    const fixed = lockedProjection?.width === width && lockedProjection.height === height;
    const objects = [];
    for (const [entry, node] of nodes) {
      const size = sizes.get(node) ?? { width: node.offsetWidth, height: node.offsetHeight };
      objects.push({ x: entry.x, y: entry.y, ...size });
      if (!fixed) {
        left = Math.min(left, entry.x);
        top = Math.min(top, entry.y);
        right = Math.max(right, entry.x + size.width);
        bottom = Math.max(bottom, entry.y + size.height);
      }
    }
    if (fixed) {
      projection = lockedProjection;
    } else {
      const inset = 5;
      const scale = Math.min(Math.max(1, width - inset * 2) / (right - left), Math.max(1, height - inset * 2) / (bottom - top));
      // Keep the map steady while its current projection still fits the scene and viewport.
      if (!projection || projection.width !== width || projection.height !== height ||
          scale > projection.scale * 1.25 ||
          left * projection.scale + projection.x < 0 || top * projection.scale + projection.y < 0 ||
          right * projection.scale + projection.x > width || bottom * projection.scale + projection.y > height) {
        projection = {
          x: width / 2 - ((left + right) / 2) * scale,
          y: height / 2 - ((top + bottom) / 2) * scale,
          scale,
          width,
          height,
        };
      }
    }
    const { x, y, scale } = projection;

    const doc = control.ownerDocument || document;
    const token = (name, fallback) => {
      try {
        const value = readThemeToken?.(name, doc);
        if (value) return value;
        const computed = getComputedStyle(doc.documentElement).getPropertyValue(name).trim();
        if (computed) return computed;
      } catch {}
      return fallback;
    };
    const itemColor = token("--text-muted", "#909097");
    const accentColor = token("--pagella-accent", token("--drag-highlight", "#858585"));

    context.fillStyle = itemColor;
    for (const item of objects) {
      context.fillRect(x + item.x * scale, y + item.y * scale, Math.max(2, item.width * scale), Math.max(2, item.height * scale));
    }
    const rect = [
      x + view.x * scale,
      y + view.y * scale,
      Math.max(2, view.width * scale),
      Math.max(2, view.height * scale),
    ];
    context.save();
    context.globalAlpha = 0.14;
    context.fillStyle = accentColor;
    context.fillRect(...rect);
    context.restore();
    context.strokeStyle = accentColor;
    context.setLineDash([3, 2]);
    context.strokeRect(...rect);
    if (animation) refresh();
  }

  function refresh(reset = false) {
    if (reset) resetSurface = true;
    if (frame === undefined) frame = requestAnimationFrame(draw);
  }

  const onDockReparent = () => {
    needsSurfaceRebuild = true;
    resetSurface = true;
    refresh(true);
  };
  let reparentHost = null;
  const attachReparentListener = () => {
    const nextHost = control.closest(".flex.flex-col.flex-1.min-w-0.min-h-0.overflow-hidden");
    if (nextHost === reparentHost) return;
    if (reparentHost) reparentHost.removeEventListener("md-dock-reparent", onDockReparent);
    reparentHost = nextHost;
    if (reparentHost) reparentHost.addEventListener("md-dock-reparent", onDockReparent);
  };
  queueMicrotask(attachReparentListener);

  const observer = new ResizeObserver((changes) => {
    attachReparentListener();
    let viewportChanged = false;
    for (const change of changes) {
      const { target } = change;
      if (target === viewport) {
        viewportChanged = true;
        continue;
      }
      if (target === control) continue;
      const size = change.borderBoxSize?.[0];
      sizes.set(target, size
        ? { width: size.inlineSize, height: size.blockSize }
        : { width: target.offsetWidth, height: target.offsetHeight });
    }
    if (viewportChanged) {
      const next = { width: viewport.clientWidth, height: viewport.clientHeight };
      // A tab host can briefly report 0x0 while it moves between groups. Keep
      // the last real size so the first nonzero size after the move still
      // recenters the camera against the old viewport.
      if (next.width > 0 && next.height > 0) {
        const previous = viewportSize;
        viewportSize = next;
        if (previous.width > 0 && previous.height > 0 &&
            (previous.width !== next.width || previous.height !== next.height)) {
          onViewportResize?.(previous, next);
        }
      }
    }
    refresh(true);
  });
  observer.observe(viewport);
  observer.observe(control);
  const visibilityObserver = typeof IntersectionObserver === "function"
    ? new IntersectionObserver(() => refresh(true))
    : null;
  visibilityObserver?.observe(viewport);
  visibilityObserver?.observe(control);

  function getPoint(event, bounds, map) {
    return {
      x: (event.clientX - bounds.left - map.x) / map.scale,
      y: (event.clientY - bounds.top - map.y) / map.scale,
    };
  }

  function isInView(point, view) {
    return point.x >= view.x && point.x <= view.x + view.width &&
      point.y >= view.y && point.y <= view.y + view.height;
  }

  function navigateTo(point) {
    if (reducedMotion.matches) {
      onNavigate(point.x, point.y);
      return;
    }
    const view = getView();
    animation = {
      ...point,
      fromX: view.x + view.width / 2,
      fromY: view.y + view.height / 2,
      projection,
      start: performance.now(),
    };
    refresh();
  }

  control.addEventListener("pointerdown", (event) => {
    if (!projection || gesture || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    control.focus({ preventScroll: true });
    control.setPointerCapture(event.pointerId);
    animation = undefined;
    pendingCenter = undefined;
    const bounds = surface.getBoundingClientRect();
    const point = getPoint(event, bounds, projection);
    const view = getView();
    const inside = isInView(point, view);
    gesture = {
      id: event.pointerId,
      bounds,
      projection,
      clientX: event.clientX,
      clientY: event.clientY,
      offsetX: inside ? view.x + view.width / 2 - point.x : 0,
      offsetY: inside ? view.y + view.height / 2 - point.y : 0,
      moved: false,
    };
  });

  function movePointer(event) {
    if (event.pointerId !== gesture?.id) return;
    if (!gesture.moved && Math.hypot(event.clientX - gesture.clientX, event.clientY - gesture.clientY) < 3) return;
    gesture.moved = true;
    control.dataset.dragging = "";
    const point = getPoint(event, gesture.bounds, gesture.projection);
    pendingCenter = { x: point.x + gesture.offsetX, y: point.y + gesture.offsetY };
    refresh();
  }

  control.addEventListener("pointermove", (event) => {
    if (gesture) {
      movePointer(event);
    } else if (projection) {
      control.toggleAttribute("data-over-viewport", isInView(getPoint(event, surface.getBoundingClientRect(), projection), getView()));
    }
  });
  control.addEventListener("pointerleave", () => control.removeAttribute("data-over-viewport"));
  control.addEventListener("pointerup", (event) => {
    if (event.pointerId !== gesture?.id) return;
    movePointer(event);
    if (!gesture.moved) navigateTo(getPoint(event, gesture.bounds, gesture.projection));
  });
  control.addEventListener("lostpointercapture", (event) => {
    if (event.pointerId !== gesture?.id) return;
    gesture = undefined;
    delete control.dataset.dragging;
    refresh();
  });
  function navigateToOverviewCenter() {
    if (!projection) return;
    const { x, y, scale, width, height } = projection;
    navigateTo({ x: (width / 2 - x) / scale, y: (height / 2 - y) / scale });
  }
  control.addEventListener("click", (event) => {
    if (event.detail !== 0) return;
    navigateToOverviewCenter();
  });
  control.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    navigateToOverviewCenter();
  });

  return {
    control,
    refresh,
    cancelNavigation() {
      animation = undefined;
      pendingCenter = undefined;
    },
    observe: (node) => observer.observe(node, { box: "border-box" }),
    unobserve: (node) => observer.unobserve(node),
    dispose() {
      if (reparentHost) reparentHost.removeEventListener("md-dock-reparent", onDockReparent);
      observer.disconnect();
      visibilityObserver?.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
    },
  };
}

exports.activate = function (api) {
  const entries = [];
  const connections = [];
  const undoStack = [];
  const createdObjectUrls = new Set();
  let shapeClipboard;
  let toolbarPinned = false;
  let nextId = 1;
  const defaultMinZoom = 0.05;
  const camera = { x: 0, y: 0, zoom: 1, minZoom: defaultMinZoom };
  const allocateId = (prefix) => `${prefix}-${nextId++}`;
  const ensureEntryId = (entry) => {
    if (!entry.id) entry.id = allocateId(entry.type === "shape" ? "shape" : "entry");
    return entry.id;
  };

  const registerTab = api.registerWorkspaceTab ?? api.registerPreviewPanel;
  registerTab({
    id: "clipboard",
    label: api.manifest.name,
    defaultSide: "right",
    openOnDemand: true,
    railIcon: "shapes",
    render(container) {
      const panel = element("div", "enhanced-clipboard");
      const viewport = element("div", "enhanced-clipboard-viewport");
      viewport.tabIndex = 0;
      viewport.setAttribute("role", "region");
      viewport.setAttribute("aria-label", api.manifest.name);
      const scene = element("div", "enhanced-clipboard-scene");
      const connectionsSvg = document.createElementNS(SVG_NAMESPACE, "svg");
      connectionsSvg.setAttribute("class", "enhanced-clipboard-connections");
      connectionsSvg.setAttribute("aria-hidden", "true");
      connectionsSvg.setAttribute("focusable", "false");
      scene.append(connectionsSvg);
      const hint = element("p", "enhanced-clipboard-hint", "点击画布，按 Ctrl+V 粘贴图片或文本");
      const tools = element("div", "enhanced-clipboard-tool-group enhanced-clipboard-view-tools");
      const marquee = element("div", "enhanced-clipboard-marquee");
      marquee.hidden = true;
      const menu = element("div", "enhanced-clipboard-menu");
      menu.hidden = true;
      menu.setAttribute("role", "menu");
      menu.setAttribute("aria-label", "画布元素操作");
      const nodes = new Map();
      const entriesByNode = new WeakMap();
      const anchorNodes = new WeakMap();
      const shapeControls = new Map();
      let selected = new Set();
      let selectedConnectionId;
      let editing;
      let menuEntry;
      let menuConnectionId;
      let menuDocument;
      let colorEdit;
      let pastePoint;
      let drag;
      let spaceDown = false;
      let placementShape;
      let placementPreview;
      let placementPreviewShape;
      let placementClientPoint;
      const readThemeToken = (name, doc) => {
        if (doc === document && typeof api.theme?.getToken === "function") {
          const v = api.theme.getToken(name);
          if (v) return v;
        }
        return "";
      };
      const overview = createOverview(viewport, nodes, camera, (x, y) => {
        camera.x = viewport.clientWidth / 2 - x * camera.zoom;
        camera.y = viewport.clientHeight / 2 - y * camera.zoom;
        pastePoint = undefined;
        refreshCamera();
      }, (previous, next) => {
        // Keep the world point at the center of the canvas stable when the
        // pane is resized (for example while opening or closing a split).
        camera.x += (next.width - previous.width) / 2;
        camera.y += (next.height - previous.height) / 2;
        refreshCamera();
      }, readThemeToken);
      const offTheme = typeof api.on === "function"
        ? api.on("theme:change", () => overview.refresh())
        : null;

      function button(label, title, action) {
        const control = element("button", "", label);
        control.type = "button";
        control.setAttribute("aria-label", title);
        control.addEventListener("click", action);
        return control;
      }

      function toolButton(label, title, action) {
        const control = button(label, title, action);
        control.classList.add("enhanced-clipboard-tool-button");
        control.addEventListener("mousedown", (event) => event.preventDefault());
        return control;
      }

      function shapeDefinition(entry) {
        return entry?.type === "shape" ? SHAPE_BY_ID.get(entry.shape) : undefined;
      }

      function isShape(entry) {
        return Boolean(shapeDefinition(entry));
      }

      function cloneEntry(entry) {
        const clone = { ...entry };
        if (entry.style) clone.style = { ...entry.style };
        return clone;
      }

      function cloneConnection(connection) {
        return {
          id: connection.id,
          source: { ...connection.source },
          target: { ...connection.target },
        };
      }

      function captureState() {
        return {
          entries: entries.map(cloneEntry),
          connections: connections.map(cloneConnection),
        };
      }

      function pushHistory(snapshot) {
        undoStack.push(snapshot);
        if (undoStack.length > 100) undoStack.shift();
      }

      function recordUndo() {
        pushHistory(captureState());
      }

      function finalizeColorEdit() {
        if (!colorEdit) return;
        const { snapshot, entryId, key } = colorEdit;
        colorEdit = undefined;
        const current = entries.find((entry) => entry.id === entryId);
        const previous = snapshot.entries.find((entry) => entry.id === entryId);
        if (current && previous && previous.style?.[key] !== current.style?.[key]) {
          pushHistory(snapshot);
        }
      }

      function restoreState(snapshot) {
        if (editing) {
          editing.editor.replaceWith(editing.text);
          delete editing.node.dataset.editing;
          editing = undefined;
        }
        cancelPlacement();
        closeMenu();
        drag = undefined;
        colorEdit = undefined;
        delete viewport.dataset.connecting;
        delete viewport.dataset.panning;
        marquee.hidden = true;
        selected = new Set();
        selectedConnectionId = undefined;
        for (const node of nodes.values()) {
          overview.unobserve(node);
          node.remove();
        }
        nodes.clear();
        entries.splice(0, entries.length, ...snapshot.entries.map(cloneEntry));
        connections.splice(0, connections.length, ...snapshot.connections.map(cloneConnection));
        for (const entry of entries) mount(entry);
        drawConnections();
        syncPropertyBar();
        hint.hidden = entries.length > 0;
        overview.refresh();
        viewport.focus({ preventScroll: true });
      }

      function undo() {
        finalizeColorEdit();
        if (!undoStack.length) return false;
        restoreState(undoStack.pop());
        return true;
      }

      function refreshCamera() {
        const { x, y, zoom } = camera;
        scene.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
        scene.style.setProperty("--resize-handle-size", `${16 / zoom}px`);
        scene.style.setProperty("--anchor-hit-size", `${18 / zoom}px`);
        const grid = 24 * zoom * 2 ** Math.max(0, Math.ceil(Math.log2(0.5 / zoom)));
        viewport.style.backgroundSize = `${grid}px ${grid}px`;
        viewport.style.backgroundPosition = `${x % grid}px ${y % grid}px`;
        const zoomLabel = `${Number((zoom * 100).toPrecision(3))}%`;
        if (zoomReadout.textContent !== zoomLabel) zoomReadout.textContent = zoomLabel;
        if (placementShape && placementPreview && placementClientPoint) {
          updatePlacementPreviewAtClient(placementClientPoint.x, placementClientPoint.y);
        }
        overview.refresh();
      }

      function toWorld(x, y) {
        return { x: (x - camera.x) / camera.zoom, y: (y - camera.y) / camera.zoom };
      }

      function center() {
        return { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 };
      }

      function zoomAt(zoom, point = center()) {
        overview.cancelNavigation();
        const world = toWorld(point.x, point.y);
        camera.zoom = Math.max(camera.minZoom, Math.min(8, zoom));
        camera.x = point.x - world.x * camera.zoom;
        camera.y = point.y - world.y * camera.zoom;
        refreshCamera();
      }

      function getSingleSelectedShape() {
        if (selected.size !== 1) return undefined;
        const entry = selected.values().next().value;
        return isShape(entry) ? entry : undefined;
      }

      function shapeStyleValue(entry, key) {
        const field = SHAPE_STYLE_FIELDS.find((item) => item.key === key);
        return normalizeHexColor(entry.style?.[key], field?.fallback ?? "#000000");
      }

      function applyShapeStyle(entry, node = nodes.get(entry)) {
        if (!node) return;
        const fill = shapeStyleValue(entry, "fill");
        const stroke = shapeStyleValue(entry, "stroke");
        node.style.setProperty("--shape-fill", fill);
        node.style.setProperty("--shape-stroke", stroke);
        node.style.setProperty("--shape-text-color", contrastTextColor(fill));
      }

      function syncPropertyBar() {
        const entry = getSingleSelectedShape();
        if (!entry) {
          properties.hidden = true;
          return;
        }
        properties.hidden = false;
        for (const { field, input } of styleControls) {
          input.value = shapeStyleValue(entry, field.key);
        }
        const index = entries.indexOf(entry);
        for (const { operation, control } of layerControls) {
          control.disabled = operation.direction > 0
            ? index >= entries.length - 1
            : index <= 0;
        }
      }

      function applyEntrySelection(entriesToSelect) {
        const next = new Set(entriesToSelect);
        if (selected.size === 1) nodes.get(selected.values().next().value).removeAttribute("data-resizable");
        for (const entry of selected) {
          if (!next.has(entry)) nodes.get(entry).removeAttribute("data-selected");
        }
        for (const entry of next) {
          if (!selected.has(entry)) nodes.get(entry).dataset.selected = "";
        }
        selected = next;
        if (selected.size === 1) nodes.get(selected.values().next().value).dataset.resizable = "";
        syncPropertyBar();
      }

      function select(entriesToSelect) {
        if (selectedConnectionId) {
          selectedConnectionId = undefined;
          drawConnections();
        }
        applyEntrySelection(entriesToSelect);
      }

      function selectConnection(connectionId) {
        if (!connections.some((connection) => connection.id === connectionId)) return;
        if (selected.size) applyEntrySelection([]);
        if (selectedConnectionId === connectionId) return;
        selectedConnectionId = connectionId;
        drawConnections();
      }

      function syncLayerOrder() {
        for (const entry of entries) {
          const node = nodes.get(entry);
          if (node) scene.append(node);
        }
      }

      function moveLayer(entry, direction) {
        const index = entries.indexOf(entry);
        const targetIndex = index + direction;
        if (index < 0 || targetIndex < 0 || targetIndex >= entries.length) return;
        recordUndo();
        [entries[index], entries[targetIndex]] = [entries[targetIndex], entries[index]];
        syncLayerOrder();
        syncPropertyBar();
        drawConnections();
      }

      function position(entry) {
        nodes.get(entry).style.transform = `translate(${entry.x}px, ${entry.y}px)`;
        overview.refresh();
        drawConnections();
      }

      function applySize(entry) {
        if (entry.width === undefined) return;
        const node = nodes.get(entry);
        node.dataset.resized = "";
        node.style.width = `${entry.width}px`;
        node.style[entry.file || isShape(entry) ? "height" : "minHeight"] = `${entry.height}px`;
        drawConnections();
      }

      function resolveAnchor(entry, anchorId) {
        const definition = shapeDefinition(entry);
        if (!definition) return undefined;
        const anchor = definition.anchors.find((item) => item.id === anchorId);
        if (!anchor) return undefined;
        return {
          x: entry.x + (entry.width ?? definition.width) * anchor.x,
          y: entry.y + (entry.height ?? definition.height) * anchor.y,
          nx: anchor.nx,
          ny: anchor.ny,
        };
      }

      function connectionExists(sourceEntryId, sourceAnchor, targetEntryId, targetAnchor) {
        return connections.some((connection) =>
          connection.source.entryId === sourceEntryId &&
          connection.source.anchor === sourceAnchor &&
          connection.target.entryId === targetEntryId &&
          connection.target.anchor === targetAnchor);
      }

      function connectionGeometry(source, target) {
        const dx = target.x - source.x;
        const dy = target.y - source.y;
        const distance = Math.hypot(dx, dy);
        const bend = Math.max(32, Math.min(120, distance * 0.42));
        const handleLength = (facing) => {
          const severity = Math.max(0, Math.min(1, (-facing - 0.1) / 0.8));
          return bend * (1 - severity * 0.82);
        };
        const sourceFacing = distance > 0.001
          ? (source.nx * dx + source.ny * dy) / distance
          : 0;
        const targetFacing = distance > 0.001
          ? (-target.nx * dx - target.ny * dy) / distance
          : 0;
        const sourceReach = handleLength(sourceFacing);
        const targetReach = handleLength(targetFacing);
        const c1x = source.x + source.nx * sourceReach;
        const c1y = source.y + source.ny * sourceReach;
        const c2x = target.x + target.nx * targetReach;
        const c2y = target.y + target.ny * targetReach;
        let tangentX = target.x - c2x;
        let tangentY = target.y - c2y;
        if (Math.hypot(tangentX, tangentY) < 0.001) {
          tangentX = dx;
          tangentY = dy;
        }
        if (Math.hypot(tangentX, tangentY) < 0.001) {
          tangentX = 1;
          tangentY = 0;
        }
        const angle = Math.atan2(tangentY, tangentX);
        const headLength = 9;
        const headHalfWidth = 4.5;
        const baseX = target.x - Math.cos(angle) * headLength;
        const baseY = target.y - Math.sin(angle) * headLength;
        const perpX = -Math.sin(angle) * headHalfWidth;
        const perpY = Math.cos(angle) * headHalfWidth;
        const n = (value) => Number(value.toFixed(2));
        return {
          line: `M ${n(source.x)} ${n(source.y)} C ${n(c1x)} ${n(c1y)} ${n(c2x)} ${n(c2y)} ${n(target.x)} ${n(target.y)}`,
          arrow: `M ${n(target.x)} ${n(target.y)} L ${n(baseX + perpX)} ${n(baseY + perpY)} L ${n(baseX - perpX)} ${n(baseY - perpY)} Z`,
        };
      }

      function appendConnectionPaths(source, target, { id, draft = false } = {}) {
        const geometry = connectionGeometry(source, target);
        const group = document.createElementNS(SVG_NAMESPACE, "g");
        group.setAttribute("class", draft
          ? "enhanced-clipboard-connection enhanced-clipboard-connection-draft"
          : "enhanced-clipboard-connection");
        if (id) group.setAttribute("data-connection-id", id);
        if (draft) group.setAttribute("data-draft", "");
        if (!draft && id === selectedConnectionId) group.classList.add("is-selected");
        const hit = document.createElementNS(SVG_NAMESPACE, "path");
        if (!draft) {
          hit.setAttribute("class", "enhanced-clipboard-connection-hit");
          hit.setAttribute("d", geometry.line);
        }
        const line = document.createElementNS(SVG_NAMESPACE, "path");
        line.setAttribute("class", "enhanced-clipboard-connection-line");
        line.setAttribute("d", geometry.line);
        const arrow = document.createElementNS(SVG_NAMESPACE, "path");
        arrow.setAttribute("class", "enhanced-clipboard-connection-arrow");
        arrow.setAttribute("d", geometry.arrow);
        if (!draft) group.append(hit);
        group.append(line, arrow);
        connectionsSvg.append(group);
      }

      function appendConnection(connection) {
        const sourceEntry = entries.find((entry) => entry.id === connection.source.entryId);
        const targetEntry = entries.find((entry) => entry.id === connection.target.entryId);
        const source = resolveAnchor(sourceEntry, connection.source.anchor);
        const target = resolveAnchor(targetEntry, connection.target.anchor);
        if (!source || !target) return;
        appendConnectionPaths(source, target, { id: connection.id });
      }

      function drawConnections() {
        connectionsSvg.replaceChildren();
        for (const connection of connections) appendConnection(connection);
        if (drag?.type !== "connect" || !drag.draftPoint) return;
        const source = resolveAnchor(drag.entry, drag.sourceAnchor);
        if (!source) return;
        let target;
        if (drag.target) {
          const targetEntry = entries.find((entry) => entry.id === drag.target.entryId);
          target = resolveAnchor(targetEntry, drag.target.anchor);
        }
        if (!target) {
          const dx = drag.draftPoint.x - source.x;
          const dy = drag.draftPoint.y - source.y;
          const length = Math.hypot(dx, dy);
          target = {
            x: drag.draftPoint.x,
            y: drag.draftPoint.y,
            nx: length > 0.001 ? -dx / length : 1,
            ny: length > 0.001 ? -dy / length : 0,
          };
        }
        appendConnectionPaths(source, target, { draft: true });
      }

      function mount(entry) {
        ensureEntryId(entry);
        const definition = shapeDefinition(entry);
        const node = element("div", "enhanced-clipboard-object");
        node.dataset.entryId = entry.id;
        if (definition) {
          node.classList.add("enhanced-clipboard-shape");
          node.dataset.shape = definition.id;
          node.dataset.shapeId = entry.id;
          for (const side of ["top", "right", "bottom", "left"]) {
            node.style.setProperty(`--shape-inset-${side}`, `${definition.textPadding[side] * 100}%`);
          }
          node.append(createShapeSurface(definition, "enhanced-clipboard-shape-surface"));
          const label = element("div", "enhanced-clipboard-text enhanced-clipboard-shape-label");
          label.dataset.placeholder = "双击输入文字";
          label.textContent = entry.text ?? "";
          node.append(label);
          const anchorMap = new Map();
          for (const anchor of definition.anchors) {
            const control = element("button", "enhanced-clipboard-anchor");
            control.type = "button";
            control.tabIndex = -1;
            control.dataset.anchorId = anchor.id;
            control.dataset.anchorLabel = anchor.label;
            const description = `从${anchor.label}拖出连线`;
            control.setAttribute("aria-label", description);
            control.title = description;
            control.style.left = `${anchor.x * 100}%`;
            control.style.top = `${anchor.y * 100}%`;
            node.append(control);
            anchorMap.set(anchor.id, control);
          }
          anchorNodes.set(entry, anchorMap);
          applyShapeStyle(entry, node);
        } else if (entry.file) {
          const image = element("img", "enhanced-clipboard-image");
          image.src = entry.url;
          image.alt = entry.file.name || "已粘贴的图片";
          image.draggable = false;
          node.append(image);
        } else {
          node.append(element("div", "enhanced-clipboard-text", entry.text));
        }
        for (const corner of ["nw", "ne", "sw", "se"]) {
          const handle = element("div", "enhanced-clipboard-resize");
          handle.dataset.resizeCorner = corner;
          handle.setAttribute("aria-hidden", "true");
          node.append(handle);
        }
        nodes.set(entry, node);
        entriesByNode.set(node, entry);
        scene.append(node);
        overview.observe(node);
        position(entry);
        applySize(entry);
      }

      function finishEdit(save, refocus = false) {
        if (!editing) return;
        const { entry, node, text, editor, before, originalText } = editing;
        editing = undefined;
        if (save) {
          if (editor.value !== originalText) pushHistory(before);
          entry.text = editor.value;
        }
        text.textContent = entry.text;
        editor.replaceWith(text);
        delete node.dataset.editing;
        if (entry.width === undefined) node.style.removeProperty("width");
        if (refocus) viewport.focus({ preventScroll: true });
      }

      function editText(entry, selectAll = false) {
        if (!entry || entry.file || editing?.entry === entry) return;
        finishEdit(true);
        const node = nodes.get(entry);
        const definition = shapeDefinition(entry);
        const text = definition
          ? node.querySelector(".enhanced-clipboard-shape-label")
          : node.firstElementChild;
        if (!text) return;
        const editor = element("textarea", definition
          ? "enhanced-clipboard-shape-editor"
          : "enhanced-clipboard-text enhanced-clipboard-editor");
        editor.setAttribute("aria-label", definition ? `编辑${definition.label}文字` : "编辑画布文字");
        if (definition) editor.placeholder = "输入文字";
        editor.value = entry.text ?? "";
        const before = captureState();
        const originalText = entry.text ?? "";
        if (!definition && entry.width === undefined) node.style.width = `${Math.max(node.offsetWidth, 180)}px`;
        select([entry]);
        node.dataset.editing = "";
        text.replaceWith(editor);
        editing = { entry, node, text, editor, before, originalText };

        if (!definition) {
          const fitEditor = () => {
            editor.style.height = "0px";
            editor.style.height = `${Math.max(entry.height ?? 0, editor.scrollHeight + 2)}px`;
          };
          editor.addEventListener("input", fitEditor);
          fitEditor();
        }
        editor.addEventListener("blur", () => finishEdit(true), { once: true });
        editor.addEventListener("keydown", (event) => {
          event.stopPropagation();
          if (event.isComposing) return;
          if (event.key === "Escape" || (event.key === "Enter" && (event.ctrlKey || event.metaKey))) {
            event.preventDefault();
            finishEdit(event.key !== "Escape", true);
          }
        });
        editor.focus({ preventScroll: true });
        if (selectAll) editor.select();
      }

      function removeSelected() {
        const toRemove = selected;
        if (!toRemove.size) return;
        recordUndo();
        const removedIds = new Set(Array.from(toRemove, (entry) => entry.id));
        select([]);
        for (let index = entries.length - 1; index >= 0; index--) {
          const entry = entries[index];
          if (!toRemove.has(entry)) continue;
          entries.splice(index, 1);
          const node = nodes.get(entry);
          overview.unobserve(node);
          node.remove();
          nodes.delete(entry);
          anchorNodes.delete(entry);
        }
        for (let index = connections.length - 1; index >= 0; index--) {
          const connection = connections[index];
          if (removedIds.has(connection.source.entryId) || removedIds.has(connection.target.entryId)) {
            connections.splice(index, 1);
          }
        }
        if (selectedConnectionId && !connections.some((connection) => connection.id === selectedConnectionId)) {
          selectedConnectionId = undefined;
        }
        drawConnections();
        hint.hidden = entries.length > 0;
        overview.refresh();
        viewport.focus({ preventScroll: true });
      }

      function removeConnection(connectionId) {
        const index = connections.findIndex((connection) => connection.id === connectionId);
        if (index < 0) return;
        recordUndo();
        connections.splice(index, 1);
        if (selectedConnectionId === connectionId) selectedConnectionId = undefined;
        drawConnections();
        viewport.focus({ preventScroll: true });
      }

      async function copyEntry(entry) {
        shapeClipboard = undefined;
        const kind = entry.file ? "图片" : "文本";
        const clipboard = viewport.ownerDocument.defaultView?.navigator.clipboard;
        try {
          if (entry.file) {
            await clipboard.write([new ClipboardItem({ "image/png": asPng(entry.file) })]);
          } else {
            await clipboard.writeText(entry.text);
          }
          api.notify(`已复制${kind}`);
        } catch {
          api.notify(`无法复制${kind}，请检查系统剪贴板权限`);
        }
      }

      function copyShapes(entriesToCopy) {
        const shapes = entriesToCopy.filter(isShape);
        if (!shapes.length) return false;
        const ids = new Set(shapes.map(ensureEntryId));
        shapeClipboard = {
          entries: shapes.map(cloneEntry),
          connections: connections
            .filter((connection) => ids.has(connection.source.entryId) && ids.has(connection.target.entryId))
            .map(cloneConnection),
          pasteCount: 0,
        };
        api.notify(shapes.length > 1 ? `已复制 ${shapes.length} 个形状` : "已复制形状");
        return true;
      }

      function pasteShapeClipboard() {
        if (!shapeClipboard?.entries?.length) return;
        recordUndo();
        shapeClipboard.pasteCount = (shapeClipboard.pasteCount ?? 0) + 1;
        const offset = 24 / camera.zoom * shapeClipboard.pasteCount;
        const idMap = new Map();
        const pastedEntries = shapeClipboard.entries.map((source) => {
          const entry = cloneEntry(source);
          entry.id = allocateId("shape");
          idMap.set(source.id, entry.id);
          entry.x += offset;
          entry.y += offset;
          return entry;
        });
        const pastedConnections = shapeClipboard.connections
          .filter((connection) => idMap.has(connection.source.entryId) && idMap.has(connection.target.entryId))
          .map((connection) => {
            const clone = cloneConnection(connection);
            clone.id = allocateId("connection");
            clone.source.entryId = idMap.get(connection.source.entryId);
            clone.target.entryId = idMap.get(connection.target.entryId);
            return clone;
          });
        for (const entry of pastedEntries) {
          entries.push(entry);
          mount(entry);
        }
        connections.push(...pastedConnections);
        select(pastedEntries);
        pastePoint = undefined;
        hint.hidden = true;
        drawConnections();
        overview.refresh();
      }

      function closeMenu() {
        menu.hidden = true;
        menuEntry = undefined;
        menuConnectionId = undefined;
        menuDocument?.removeEventListener("pointerdown", dismissMenu, true);
        menuDocument = undefined;
      }

      function showMenuAt(x, y, focusTarget) {
        const rect = viewport.getBoundingClientRect();
        menu.hidden = false;
        menu.style.left = `${Math.max(0, Math.min(x - rect.left, rect.width - menu.offsetWidth))}px`;
        menu.style.top = `${Math.max(0, Math.min(y - rect.top, rect.height - menu.offsetHeight))}px`;
        focusTarget.focus({ preventScroll: true });
      }

      function openMenu(entry, x, y) {
        closeMenu();
        menuDocument = viewport.ownerDocument;
        menuDocument.addEventListener("pointerdown", dismissMenu, true);
        if (!selected.has(entry)) select([entry]);
        menuEntry = entry;
        menuEdit.hidden = Boolean(entry.file);
        menuCopy.hidden = false;
        const index = entries.indexOf(entry);
        for (const { operation, control } of menuLayerControls) {
          control.hidden = !isShape(entry);
          control.disabled = !control.hidden && (operation.direction > 0
            ? index >= entries.length - 1
            : index <= 0);
        }
        menuRemove.hidden = false;
        menuRemove.title = "删除所选元素";
        menuRemove.textContent = selected.size > 1 ? `删除所选（${selected.size}）` : "删除";
        showMenuAt(x, y, menuEdit.hidden ? menuCopy : menuEdit);
      }

      function openConnectionMenu(connectionId, x, y) {
        closeMenu();
        menuDocument = viewport.ownerDocument;
        menuDocument.addEventListener("pointerdown", dismissMenu, true);
        selectConnection(connectionId);
        menuConnectionId = connectionId;
        menuEdit.hidden = true;
        menuCopy.hidden = true;
        for (const { control } of menuLayerControls) {
          control.hidden = true;
          control.disabled = false;
        }
        menuRemove.hidden = false;
        menuRemove.title = "删除连线";
        menuRemove.textContent = "删除连线";
        showMenuAt(x, y, menuRemove);
      }

      function fit() {
        overview.cancelNavigation();
        if (!entries.length) {
          Object.assign(camera, { x: 0, y: 0, zoom: 1, minZoom: defaultMinZoom });
        } else {
          let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
          for (const entry of entries) {
            const node = nodes.get(entry);
            left = Math.min(left, entry.x);
            top = Math.min(top, entry.y);
            right = Math.max(right, entry.x + node.offsetWidth);
            bottom = Math.max(bottom, entry.y + node.offsetHeight);
          }
          const point = center();
          const zoom = Math.min(1, Math.max(1, point.x * 1.8) / (right - left), Math.max(1, point.y * 1.8) / (bottom - top));
          camera.minZoom = Math.min(defaultMinZoom, zoom);
          camera.zoom = zoom;
          camera.x = point.x - (left + right) / 2 * zoom;
          camera.y = point.y - (top + bottom) / 2 * zoom;
        }
        pastePoint = undefined;
        refreshCamera();
      }

      function updateConnectionDrag(event) {
        if (drag?.type !== "connect" || drag.id !== event.pointerId) return;
        drag.moved = true;
        pastePoint = undefined;
        const bounds = viewport.getBoundingClientRect();
        const screenX = event.clientX - bounds.left;
        const screenY = event.clientY - bounds.top;
        drag.draftPoint = toWorld(screenX, screenY);
        let best;
        for (const entry of entries) {
          if (entry.id === drag.sourceEntryId) continue;
          const definition = shapeDefinition(entry);
          if (!definition) continue;
          for (const anchor of definition.anchors) {
            if (connectionExists(drag.sourceEntryId, drag.sourceAnchor, entry.id, anchor.id)) continue;
            const point = resolveAnchor(entry, anchor.id);
            if (!point) continue;
            const anchorScreenX = camera.x + point.x * camera.zoom;
            const anchorScreenY = camera.y + point.y * camera.zoom;
            const distance = Math.hypot(anchorScreenX - screenX, anchorScreenY - screenY);
            if (distance <= 20 && (!best || distance < best.distance)) {
              best = {
                entryId: entry.id,
                anchor: anchor.id,
                distance,
                snapNode: anchorNodes.get(entry)?.get(anchor.id),
              };
            }
          }
        }
        if (drag.snapNode) drag.snapNode.removeAttribute("data-snap-target");
        drag.snapNode = best?.snapNode;
        drag.target = best ? { entryId: best.entryId, anchor: best.anchor } : undefined;
        if (drag.snapNode) drag.snapNode.setAttribute("data-snap-target", "");
        drawConnections();
      }

      function clearConnectionDragVisuals(current) {
        current.snapNode?.removeAttribute("data-snap-target");
        current.sourceNode?.removeAttribute("data-connecting");
        delete viewport.dataset.connecting;
        current.snapNode = undefined;
        current.draftPoint = undefined;
        current.target = undefined;
      }

      function finishConnectionDrag(commit) {
        if (drag?.type !== "connect") return;
        const current = drag;
        if (commit && current.target &&
            !connectionExists(current.sourceEntryId, current.sourceAnchor, current.target.entryId, current.target.anchor)) {
          recordUndo();
          connections.push({
            id: allocateId("connection"),
            source: { entryId: current.sourceEntryId, anchor: current.sourceAnchor },
            target: { entryId: current.target.entryId, anchor: current.target.anchor },
          });
        }
        clearConnectionDragVisuals(current);
        drag = undefined;
        drawConnections();
      }

      viewport.addEventListener("pointerdown", (event) => {
        if (event.target === editing?.editor || drag || ![0, 1, 2].includes(event.button)) return;
        const connectionId = event.target.closest?.("[data-connection-id]")?.dataset.connectionId;
        if (placementShape && event.button === 2) {
          event.preventDefault();
          overview.cancelNavigation();
          cancelPlacement(true);
          return;
        }
        if (placementShape && event.button === 0 && !spaceDown) {
          event.preventDefault();
          overview.cancelNavigation();
          const rect = viewport.getBoundingClientRect();
          const point = toWorld(event.clientX - rect.left, event.clientY - rect.top);
          const shapeId = placementShape;
          cancelPlacement();
          insertShape(shapeId, point);
          return;
        }
        if (connectionId && event.button === 2) {
          event.preventDefault();
          overview.cancelNavigation();
          viewport.focus({ preventScroll: true });
          openConnectionMenu(connectionId, event.clientX, event.clientY);
          return;
        }
        if (connectionId && event.button === 0 && !spaceDown) {
          event.preventDefault();
          overview.cancelNavigation();
          viewport.focus({ preventScroll: true });
          selectConnection(connectionId);
          return;
        }
        const entry = entriesByNode.get(event.target.closest(".enhanced-clipboard-object"));
        if (editing && entry === editing.entry) return;
        overview.cancelNavigation();
        event.preventDefault();
        viewport.focus({ preventScroll: true });
        const additive = event.ctrlKey || event.metaKey;
        const corner = event.target.closest("[data-resize-corner]")?.dataset.resizeCorner;
        const anchorElement = event.target.closest(".enhanced-clipboard-anchor");
        const anchorId = isShape(entry) && anchorElement?.closest(".enhanced-clipboard-object") === nodes.get(entry)
          ? anchorElement.dataset.anchorId
          : undefined;
        let type;
        if (event.button === 2) {
          type = "box";
        } else if (event.button === 0 && !spaceDown && entry) {
          if (anchorId && shapeDefinition(entry).anchors.some((anchor) => anchor.id === anchorId)) {
            type = "connect";
          } else if (corner) {
            type = "resize";
          } else {
            type = "move";
          }
        } else {
          type = "pan";
        }
        if (type === "connect") {
          pastePoint = undefined;
          select([entry]);
        } else if (type === "move") {
          pastePoint = undefined;
          if (additive && selected.has(entry)) {
            select([...selected].filter((item) => item !== entry));
            return;
          }
          if (!selected.has(entry)) select(additive ? [...selected, entry] : [entry]);
        } else if (type === "pan" && event.button === 0 && !spaceDown) {
          select([]);
        }
        viewport.setPointerCapture(event.pointerId);
        drag = {
          id: event.pointerId,
          type,
          entry,
          additive,
          clientX: event.clientX,
          clientY: event.clientY,
          x: camera.x,
          y: camera.y,
          moved: false,
          canPlace: type === "pan" && event.button === 0 && !spaceDown,
        };
        if (type === "connect") {
          drag.sourceEntryId = entry.id;
          drag.sourceAnchor = anchorId;
          drag.sourceNode = anchorNodes.get(entry)?.get(anchorId);
          drag.sourceNode?.setAttribute("data-connecting", "");
          drag.draftPoint = undefined;
          drag.target = undefined;
          drag.snapNode = undefined;
          viewport.dataset.connecting = "";
        } else if (type === "move") {
          drag.undoSnapshot = captureState();
          drag.positions = Array.from(selected, (item) => ({ item, x: item.x, y: item.y }));
        } else if (type === "resize") {
          drag.undoSnapshot = captureState();
          const node = nodes.get(entry);
          drag.size = { x: entry.x, y: entry.y, width: node.offsetWidth, height: node.offsetHeight };
          drag.fromLeft = corner.includes("w");
          drag.fromTop = corner.includes("n");
        } else if (type === "box") {
          drag.bounds = viewport.getBoundingClientRect();
          drag.initialSelection = selected;
          drag.items = Array.from(nodes, ([item, node]) => ({
            item,
            right: item.x + node.offsetWidth,
            bottom: item.y + node.offsetHeight,
          }));
        }
      });

      function resize(drag, dx, dy) {
        const { entry, size, fromLeft, fromTop } = drag;
        const dw = dx / camera.zoom * (fromLeft ? -1 : 1);
        const dh = dy / camera.zoom * (fromTop ? -1 : 1);
        if (entry.file || shapeDefinition(entry)?.aspectLocked) {
          const scale = 1 + (dw * size.width + dh * size.height) / (size.width ** 2 + size.height ** 2);
          const minScale = Math.min(1, 24 / Math.max(size.width, size.height));
          entry.width = size.width * Math.max(minScale, scale);
          entry.height = size.height * Math.max(minScale, scale);
        } else {
          entry.width = Math.max(Math.min(64, size.width), size.width + dw);
          entry.height = Math.max(Math.min(30, size.height), size.height + dh);
        }
        applySize(entry);
        if (fromLeft) entry.x = size.x + size.width - entry.width;
        if (fromTop) {
          entry.y = size.y + size.height -
            (isShape(entry) ? entry.height : nodes.get(entry).offsetHeight);
        }
        position(entry);
      }

      function updateDrag(event) {
        if (!drag) {
          if (placementShape) updatePlacementPreviewAtClient(event.clientX, event.clientY);
          return;
        }
        if (drag.id !== event.pointerId) return;
        const dx = event.clientX - drag.clientX;
        const dy = event.clientY - drag.clientY;
        if (!drag.moved && Math.hypot(dx, dy) < 3) return;
        if (drag.type === "connect") {
          updateConnectionDrag(event);
          return;
        }
        if (drag.undoSnapshot && !drag.undoRecorded) {
          drag.undoRecorded = true;
          pushHistory(drag.undoSnapshot);
        }
        drag.moved = true;
        pastePoint = undefined;
        if (drag.type === "move") {
          for (const { item, x, y } of drag.positions) {
            item.x = x + dx / camera.zoom;
            item.y = y + dy / camera.zoom;
            position(item);
          }
        } else if (drag.type === "resize") {
          resize(drag, dx, dy);
        } else if (drag.type === "box") {
          const x = Math.min(drag.clientX, event.clientX) - drag.bounds.left;
          const y = Math.min(drag.clientY, event.clientY) - drag.bounds.top;
          const width = Math.abs(dx);
          const height = Math.abs(dy);
          Object.assign(marquee.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
          marquee.hidden = false;
          const from = toWorld(x, y);
          const to = toWorld(x + width, y + height);
          const hits = new Set(drag.additive ? drag.initialSelection : []);
          for (const { item, right, bottom } of drag.items) {
            if (item.x <= to.x && right >= from.x && item.y <= to.y && bottom >= from.y) hits.add(item);
          }
          select(hits);
        } else {
          viewport.dataset.panning = "";
          camera.x = drag.x + dx;
          camera.y = drag.y + dy;
          refreshCamera();
          if (placementShape) updatePlacementPreviewAtClient(event.clientX, event.clientY);
        }
      }

      viewport.addEventListener("pointermove", updateDrag);
      viewport.addEventListener("pointerleave", () => {
        if (!drag && placementPreview) placementPreview.hidden = true;
      });
      viewport.addEventListener("pointerup", (event) => {
        if (drag?.id !== event.pointerId) return;
        if (drag.type === "connect") {
          if (Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) < 3) {
            finishConnectionDrag(false);
            return;
          }
          updateConnectionDrag(event);
          finishConnectionDrag(true);
          return;
        }
        updateDrag(event);
        if (drag.moved) return;
        if (drag.type === "box" && drag.entry) {
          openMenu(drag.entry, event.clientX, event.clientY);
        } else if (drag.type === "move" && !drag.additive) {
          select([drag.entry]);
        } else if (drag.canPlace) {
          const rect = viewport.getBoundingClientRect();
          pastePoint = toWorld(event.clientX - rect.left, event.clientY - rect.top);
        }
      });
      viewport.addEventListener("pointercancel", (event) => {
        if (drag?.id !== event.pointerId) return;
        if (drag.type === "connect") {
          finishConnectionDrag(false);
          return;
        }
        if (drag.type === "box") select(drag.initialSelection);
        drag = undefined;
        marquee.hidden = true;
        delete viewport.dataset.panning;
      });
      viewport.addEventListener("lostpointercapture", (event) => {
        if (drag?.id !== event.pointerId) return;
        if (drag.type === "connect") {
          finishConnectionDrag(false);
          return;
        }
        drag = undefined;
        marquee.hidden = true;
        delete viewport.dataset.panning;
      });
      viewport.addEventListener("dblclick", (event) => {
        const target = viewport.ownerDocument.elementFromPoint(event.clientX, event.clientY);
        if (!target || target === editing?.editor) return;
        const entry = entriesByNode.get(target.closest(".enhanced-clipboard-object"));
        if (!entry || entry.file) return;
        const onShape = isShape(entry) &&
          !target.closest(".enhanced-clipboard-anchor, [data-resize-corner]");
        if (target.closest(".enhanced-clipboard-text") || onShape) editText(entry, true);
      });
      panel.addEventListener("contextmenu", (event) => {
        if (event.target !== editing?.editor) event.preventDefault();
      });
      viewport.addEventListener("wheel", (event) => {
        if (event.target === editing?.editor) return;
        event.preventDefault();
        if (drag) return;
        overview.cancelNavigation();
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
        pastePoint = undefined;
        if (event.ctrlKey || event.metaKey) {
          const rect = viewport.getBoundingClientRect();
          zoomAt(camera.zoom * Math.exp(-event.deltaY * unit * 0.002), {
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
          });
        } else {
          camera.x -= (event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX) * unit;
          if (!event.shiftKey || event.deltaX) camera.y -= event.deltaY * unit;
          refreshCamera();
        }
      }, { passive: false });

      viewport.addEventListener("keydown", (event) => {
        if (event.isComposing) return;
        if (event.code === "Space") {
          event.preventDefault();
          spaceDown = true;
        } else if (event.key === "Escape") {
          if (drag?.type === "connect") {
            finishConnectionDrag(false);
          } else if (placementShape) {
            cancelPlacement(true);
          } else {
            select([]);
          }
        } else if (selected.size === 1 && event.key === "F2") {
          const entry = selected.values().next().value;
          if (!entry.file) {
            event.preventDefault();
            editText(entry, true);
          }
        } else if ((selected.size || selectedConnectionId) && (event.key === "Delete" || event.key === "Backspace") && !drag) {
          event.preventDefault();
          if (selectedConnectionId) removeConnection(selectedConnectionId);
          else removeSelected();
        } else if (selected.size && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
          event.preventDefault();
          const entry = Array.from(selected).at(-1);
          const rect = nodes.get(entry).getBoundingClientRect();
          openMenu(entry, rect.left, rect.bottom);
        }
      });
      viewport.addEventListener("keyup", (event) => {
        if (event.code === "Space") spaceDown = false;
      });
      viewport.addEventListener("blur", () => { spaceDown = false; });

      const handlePanelKeydown = (event) => {
        if (event.isComposing || event.target === editing?.editor) return;
        if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z") {
          event.preventDefault();
          undo();
          return;
        }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c" && selected.size) {
          event.preventDefault();
          if (!event.repeat) {
            const chosen = Array.from(selected);
            const shapes = chosen.filter(isShape);
            if (shapes.length) copyShapes(shapes);
            else void copyEntry(chosen.at(-1));
          }
        }
      };
      panel.addEventListener("keydown", handlePanelKeydown);
      const onDocumentCopy = (event) => {
        if (event.target === editing?.editor || !panel.contains(event.target)) {
          shapeClipboard = undefined;
        }
      };
      viewport.ownerDocument.addEventListener("copy", onDocumentCopy);

      function paste(event) {
        if (event.target === editing?.editor) return;
        const data = event.clipboardData;
        if (!data) return;
        event.preventDefault();
        cancelPlacement();
        if (shapeClipboard) {
          pasteShapeClipboard();
          return;
        }
        const incoming = Array.from(data.files)
          .filter((file) => file.type.startsWith("image/"))
          .map((file) => ({ file, url: URL.createObjectURL(file) }));
        const text = data.getData("text/plain");
        if (text) incoming.push({ text });
        if (!incoming.length) {
          api.notify("剪贴板中没有可粘贴的图片或文本");
          return;
        }
        for (const entry of incoming) {
          if (entry.url) createdObjectUrls.add(entry.url);
        }
        recordUndo();
        const point = center();
        const at = pastePoint ?? toWorld(point.x, point.y);
        let x = at.x;
        let y = at.y;
        for (const [index, entry] of incoming.entries()) {
          ensureEntryId(entry);
          Object.assign(entry, { x, y });
          mount(entry);
          const node = nodes.get(entry);
          if (index === 0 && !pastePoint) {
            entry.x -= node.offsetWidth / 2;
            entry.y -= node.offsetHeight / 2;
            const offset = 24 / camera.zoom;
            while (entries.some((other) => Math.abs(other.x - entry.x) < offset && Math.abs(other.y - entry.y) < offset)) {
              entry.x += offset;
              entry.y += offset;
            }
            position(entry);
          }
          entries.push(entry);
          x = entry.x + node.offsetWidth + 16;
          y = entry.y;
        }
        select(incoming);
        pastePoint = undefined;
        hint.hidden = true;
      }

      function syncPlacementTools() {
        for (const [shapeId, control] of shapeControls) {
          control.setAttribute("aria-pressed", shapeId === placementShape ? "true" : "false");
        }
      }

      function ensurePlacementPreview(definition) {
        if (placementPreview && placementPreviewShape === definition.id) return placementPreview;
        placementPreview?.remove();
        const node = element("div", "enhanced-clipboard-object enhanced-clipboard-shape enhanced-clipboard-placement-preview");
        node.dataset.placementShape = definition.id;
        node.setAttribute("aria-hidden", "true");
        node.style.width = `${definition.width}px`;
        node.style.height = `${definition.height}px`;
        node.append(createShapeSurface(definition, "enhanced-clipboard-shape-surface"));
        const fillFallback = SHAPE_STYLE_FIELDS.find((field) => field.key === "fill")?.fallback ?? "#e0ecff";
        const strokeFallback = SHAPE_STYLE_FIELDS.find((field) => field.key === "stroke")?.fallback ?? "#5c7fa8";
        node.style.setProperty("--shape-fill", fillFallback);
        node.style.setProperty("--shape-stroke", strokeFallback);
        node.hidden = true;
        scene.append(node);
        placementPreview = node;
        placementPreviewShape = definition.id;
        return node;
      }

      function updatePlacementPreviewAtClient(clientX, clientY) {
        if (!placementShape) return;
        const definition = SHAPE_BY_ID.get(placementShape);
        if (!definition) return;
        const node = ensurePlacementPreview(definition);
        const rect = viewport.getBoundingClientRect();
        const world = toWorld(clientX - rect.left, clientY - rect.top);
        node.style.transform = `translate(${world.x - definition.width / 2}px, ${world.y - definition.height / 2}px)`;
        node.hidden = false;
        placementClientPoint = { x: clientX, y: clientY };
      }

      function cancelPlacement(refocus = false) {
        if (!placementShape) return;
        placementShape = undefined;
        placementClientPoint = undefined;
        delete viewport.dataset.placing;
        if (placementPreview) placementPreview.hidden = true;
        syncPlacementTools();
        hint.hidden = entries.length > 0;
        if (refocus) viewport.focus({ preventScroll: true });
      }

      function beginPlacement(shapeId) {
        const definition = SHAPE_BY_ID.get(shapeId);
        if (!definition) return;
        finishEdit(true);
        if (placementShape === shapeId) {
          cancelPlacement();
          return;
        }
        placementShape = shapeId;
        placementClientPoint = undefined;
        viewport.dataset.placing = "";
        hint.hidden = true;
        if (placementPreview) placementPreview.hidden = true;
        syncPlacementTools();
      }

      function insertShape(shapeId, point) {
        const definition = SHAPE_BY_ID.get(shapeId);
        if (!definition) return;
        finishEdit(true);
        recordUndo();
        const viewCenter = center();
        const world = point ?? toWorld(viewCenter.x, viewCenter.y);
        const x = world.x - definition.width / 2;
        const y = world.y - definition.height / 2;
        const style = {};
        for (const field of SHAPE_STYLE_FIELDS) style[field.key] = field.fallback;
        const entry = {
          id: allocateId("shape"),
          type: "shape",
          shape: definition.id,
          text: "",
          x,
          y,
          width: definition.width,
          height: definition.height,
          style,
        };
        entries.push(entry);
        mount(entry);
        select([entry]);
        hint.hidden = true;
        pastePoint = undefined;
        viewport.focus({ preventScroll: true });
      }

      const shapeTools = element("div", "enhanced-clipboard-tool-group enhanced-clipboard-shape-tools");
      const shapeToolsRow = element("div", "enhanced-clipboard-tool-group-row");
      for (const definition of SHAPE_DEFINITIONS) {
        const control = toolButton("", definition.label, () => beginPlacement(definition.id));
        control.dataset.insertShape = definition.id;
        control.title = definition.label;
        control.setAttribute("aria-pressed", "false");
        control.append(createShapeSurface(definition, "enhanced-clipboard-shape-icon"));
        shapeToolsRow.append(control);
        shapeControls.set(definition.id, control);
      }
      shapeTools.append(shapeToolsRow, element("span", "enhanced-clipboard-tool-group-label", "插入形状"));

      const properties = element("div", "enhanced-clipboard-properties");
      properties.hidden = true;
      properties.setAttribute("role", "group");
      properties.setAttribute("aria-label", "形状属性");
      const colorTools = element("div", "enhanced-clipboard-tool-group enhanced-clipboard-color-tools");
      const colorRow = element("div", "enhanced-clipboard-tool-group-row");
      const styleControls = [];
      for (const field of SHAPE_STYLE_FIELDS) {
        const label = element("label", "enhanced-clipboard-property");
        label.title = field.label;
        label.append(element("span", "enhanced-clipboard-sr-only", field.label));
        const input = element("input");
        input.type = "color";
        input.dataset.shapeStyle = field.key;
        input.setAttribute("aria-label", field.label);
        input.title = field.label;
        input.addEventListener("input", () => {
          const entry = getSingleSelectedShape();
          if (!entry) return;
          const value = normalizeHexColor(input.value, field.fallback);
          if (!colorEdit || colorEdit.entryId !== entry.id || colorEdit.key !== field.key) {
            finalizeColorEdit();
            colorEdit = { snapshot: captureState(), entryId: entry.id, key: field.key };
          }
          if (!entry.style) entry.style = {};
          if (entry.style[field.key] === value) return;
          entry.style[field.key] = value;
          applyShapeStyle(entry);
        });
        input.addEventListener("change", finalizeColorEdit);
        input.addEventListener("blur", finalizeColorEdit);
        label.append(input);
        colorRow.append(label);
        styleControls.push({ field, input });
      }
      colorTools.append(colorRow, element("span", "enhanced-clipboard-tool-group-label", "颜色"));

      const layerTools = element("div", "enhanced-clipboard-tool-group enhanced-clipboard-layer-tools");
      const layerRow = element("div", "enhanced-clipboard-tool-group-row");
      const layerControls = [];
      for (const operation of LAYER_OPERATIONS) {
        const control = toolButton("", operation.label, () => {
          const entry = getSingleSelectedShape();
          if (!entry) return;
          moveLayer(entry, operation.direction);
          viewport.focus({ preventScroll: true });
        });
        control.dataset.layerAction = operation.id;
        control.title = operation.label;
        control.innerHTML = layerArrowIcon(operation.direction);
        layerRow.append(control);
        layerControls.push({ operation, control });
      }
      layerTools.append(layerRow, element("span", "enhanced-clipboard-tool-group-label", "层级"));
      properties.append(colorTools, layerTools);

      const fitBtn = toolButton("", "适应全部内容", fit);
      fitBtn.title = "适应全部内容";
      fitBtn.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
      const zoomReadout = toolButton("", "重置缩放到 100%", () => zoomAt(1));
      zoomReadout.classList.add("enhanced-clipboard-zoom-readout");
      const zoomOut = toolButton("−", "缩小", () => zoomAt(camera.zoom / 1.25));
      const zoomIn = toolButton("+", "放大", () => zoomAt(camera.zoom * 1.25));
      const toolsRow = element("div", "enhanced-clipboard-tool-group-row");
      toolsRow.append(zoomOut, zoomReadout, zoomIn, fitBtn);
      tools.append(toolsRow, element("span", "enhanced-clipboard-tool-group-label", "视图"));
      const menuEdit = button("编辑文字", "编辑文字", () => {
        const entry = menuEntry;
        closeMenu();
        editText(entry);
      });
      const menuCopy = button("复制此元素", "复制此元素", () => {
        if (menuEntry) {
          if (isShape(menuEntry)) copyShapes([menuEntry]);
          else void copyEntry(menuEntry);
        }
        closeMenu();
        viewport.focus({ preventScroll: true });
      });
      const menuLayerControls = [];
      for (const operation of LAYER_OPERATIONS) {
        const control = button(operation.label, operation.label, () => {
          const entry = menuEntry;
          closeMenu();
          if (entry) moveLayer(entry, operation.direction);
          viewport.focus({ preventScroll: true });
        });
        control.dataset.layerMenu = operation.id;
        menuLayerControls.push({ operation, control });
      }
      const menuRemove = button("删除", "删除所选元素", () => {
        const connectionId = menuConnectionId;
        closeMenu();
        if (connectionId) removeConnection(connectionId);
        else removeSelected();
      });
      const menuItems = [menuEdit, menuCopy, ...menuLayerControls.map(({ control }) => control), menuRemove];
      for (const item of menuItems) item.setAttribute("role", "menuitem");
      menu.append(...menuItems);
      menu.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          closeMenu();
          viewport.focus({ preventScroll: true });
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const items = menuItems.filter((item) => !item.hidden && !item.disabled);
          const step = event.key === "ArrowDown" ? 1 : -1;
          items[(items.indexOf(menu.ownerDocument.activeElement) + step + items.length) % items.length].focus();
        } else if (event.key === "Tab") {
          closeMenu();
        }
      });
      function dismissMenu(event) {
        if (!menu.hidden && !menu.contains(event.target)) closeMenu();
      }
      const pinButton = toolButton("", "固定工具栏", () => setToolbarPinned(!toolbarPinned));
      pinButton.classList.add("enhanced-clipboard-pin-button");
      pinButton.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';
      const toolbar = element("div", "enhanced-clipboard-toolbar");
      const toolbarScroll = element("div", "enhanced-clipboard-toolbar-scroll");
      toolbarScroll.append(shapeTools, properties, tools, pinButton);
      toolbar.append(toolbarScroll);
      const toolbarChrome = element("div", "enhanced-clipboard-chrome");
      const toolbarHotspot = element("div", "enhanced-clipboard-hotspot");
      toolbarHotspot.setAttribute("aria-hidden", "true");
      const toolbarBar = element("div", "enhanced-clipboard-bar");
      toolbarBar.append(toolbar);
      toolbarChrome.append(toolbarHotspot, toolbarBar);
      let toolbarHideTimer;
      const showToolbar = () => {
        if (toolbarHideTimer !== undefined) {
          clearTimeout(toolbarHideTimer);
          toolbarHideTimer = undefined;
        }
        toolbarChrome.classList.add("is-visible");
      };
      const syncToolbarPin = () => {
        const label = toolbarPinned ? "取消固定工具栏" : "固定工具栏";
        pinButton.setAttribute("aria-pressed", toolbarPinned ? "true" : "false");
        pinButton.setAttribute("aria-label", label);
        pinButton.title = label;
      };
      const setToolbarPinned = (pinned) => {
        toolbarPinned = Boolean(pinned);
        toolbarChrome.classList.toggle("is-pinned", toolbarPinned);
        if (toolbarPinned) showToolbar();
        else if (!toolbarChrome.matches(":hover")) toolbarChrome.classList.remove("is-visible");
        syncToolbarPin();
      };
      const scheduleHideToolbar = () => {
        if (toolbarPinned) return;
        if (toolbarHideTimer !== undefined) clearTimeout(toolbarHideTimer);
        toolbarHideTimer = setTimeout(() => {
          toolbarHideTimer = undefined;
          toolbarChrome.classList.remove("is-visible");
        }, 300);
      };
      toolbarChrome.addEventListener("pointerenter", showToolbar);
      toolbarChrome.addEventListener("pointerleave", scheduleHideToolbar);
      toolbarChrome.classList.toggle("is-pinned", toolbarPinned);
      syncToolbarPin();
      const stage = element("div", "enhanced-clipboard-stage");
      panel.addEventListener("paste", paste);
      viewport.append(scene, hint, marquee);
      stage.append(viewport, overview.control, menu);
      panel.append(toolbarChrome, stage);
      container.append(panel);
      for (const entry of entries) mount(entry);
      drawConnections();
      hint.hidden = entries.length > 0;
      refreshCamera();
      return () => {
        if (typeof offTheme === "function") offTheme();
        finishEdit(true);
        overview.dispose();
        panel.removeEventListener("paste", paste);
        panel.removeEventListener("keydown", handlePanelKeydown);
        viewport.ownerDocument.removeEventListener("copy", onDocumentCopy);
        if (toolbarHideTimer !== undefined) clearTimeout(toolbarHideTimer);
        closeMenu();
      };
    },
  });
  return () => {
    for (const url of createdObjectUrls) URL.revokeObjectURL(url);
  };
};
