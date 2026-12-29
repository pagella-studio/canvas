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
  const defaultMinZoom = 0.05;
  const camera = { x: 0, y: 0, zoom: 1, minZoom: defaultMinZoom };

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
      const hint = element("p", "enhanced-clipboard-hint", "点击画布，按 Ctrl+V 粘贴图片或文本");
      const tools = element("div", "enhanced-clipboard-tools");
      const marquee = element("div", "enhanced-clipboard-marquee");
      marquee.hidden = true;
      const menu = element("div", "enhanced-clipboard-menu");
      menu.hidden = true;
      menu.setAttribute("role", "menu");
      menu.setAttribute("aria-label", "画布元素操作");
      const nodes = new Map();
      const entriesByNode = new WeakMap();
      let selected = new Set();
      let editing;
      let menuEntry;
      let menuDocument;
      let pastePoint;
      let drag;
      let spaceDown = false;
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

      function refreshCamera() {
        const { x, y, zoom } = camera;
        scene.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
        scene.style.setProperty("--resize-handle-size", `${16 / zoom}px`);
        const grid = 24 * zoom * 2 ** Math.max(0, Math.ceil(Math.log2(0.5 / zoom)));
        viewport.style.backgroundSize = `${grid}px ${grid}px`;
        viewport.style.backgroundPosition = `${x % grid}px ${y % grid}px`;
        const zoomLabel = `${Number((zoom * 100).toPrecision(3))}%`;
        if (zoomReadout.textContent !== zoomLabel) zoomReadout.textContent = zoomLabel;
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

      function select(entriesToSelect) {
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
      }

      function position(entry) {
        nodes.get(entry).style.transform = `translate(${entry.x}px, ${entry.y}px)`;
        overview.refresh();
      }

      function applySize(entry) {
        if (entry.width === undefined) return;
        const node = nodes.get(entry);
        node.dataset.resized = "";
        node.style.width = `${entry.width}px`;
        node.style[entry.file ? "height" : "minHeight"] = `${entry.height}px`;
      }

      function mount(entry) {
        const node = element("div", "enhanced-clipboard-object");
        if (entry.file) {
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
        const { entry, node, text, editor } = editing;
        editing = undefined;
        if (save) entry.text = editor.value;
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
        const text = node.firstElementChild;
        const editor = element("textarea", "enhanced-clipboard-text enhanced-clipboard-editor");
        editor.setAttribute("aria-label", "编辑画布文字");
        editor.value = entry.text;
        if (entry.width === undefined) node.style.width = `${Math.max(node.offsetWidth, 180)}px`;
        select([entry]);
        node.dataset.editing = "";
        text.replaceWith(editor);
        editing = { entry, node, text, editor };

        const fitEditor = () => {
          editor.style.height = "0px";
          editor.style.height = `${Math.max(entry.height ?? 0, editor.scrollHeight + 2)}px`;
        };
        editor.addEventListener("input", fitEditor);
        editor.addEventListener("blur", () => finishEdit(true), { once: true });
        editor.addEventListener("keydown", (event) => {
          event.stopPropagation();
          if (event.isComposing) return;
          if (event.key === "Escape" || (event.key === "Enter" && (event.ctrlKey || event.metaKey))) {
            event.preventDefault();
            finishEdit(event.key !== "Escape", true);
          }
        });
        fitEditor();
        editor.focus({ preventScroll: true });
        if (selectAll) editor.select();
      }

      function removeSelected() {
        const toRemove = selected;
        select([]);
        for (let index = entries.length - 1; index >= 0; index--) {
          const entry = entries[index];
          if (!toRemove.has(entry)) continue;
          entries.splice(index, 1);
          const node = nodes.get(entry);
          overview.unobserve(node);
          node.remove();
          nodes.delete(entry);
          if (entry.url) URL.revokeObjectURL(entry.url);
        }
        hint.hidden = entries.length > 0;
        overview.refresh();
        viewport.focus({ preventScroll: true });
      }

      async function copyEntry(entry) {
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

      function closeMenu() {
        menu.hidden = true;
        menuEntry = undefined;
        menuDocument?.removeEventListener("pointerdown", dismissMenu, true);
        menuDocument = undefined;
      }

      function openMenu(entry, x, y) {
        closeMenu();
        menuDocument = viewport.ownerDocument;
        menuDocument.addEventListener("pointerdown", dismissMenu, true);
        if (!selected.has(entry)) select([entry]);
        menuEntry = entry;
        menuEdit.hidden = Boolean(entry.file);
        menuRemove.textContent = selected.size > 1 ? `删除所选（${selected.size}）` : "删除";
        const rect = viewport.getBoundingClientRect();
        menu.hidden = false;
        menu.style.left = `${Math.max(0, Math.min(x - rect.left, rect.width - menu.offsetWidth))}px`;
        menu.style.top = `${Math.max(0, Math.min(y - rect.top, rect.height - menu.offsetHeight))}px`;
        (menuEdit.hidden ? menuCopy : menuEdit).focus({ preventScroll: true });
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

      viewport.addEventListener("pointerdown", (event) => {
        if (event.target === editing?.editor || drag || ![0, 1, 2].includes(event.button)) return;
        overview.cancelNavigation();
        event.preventDefault();
        viewport.focus({ preventScroll: true });
        const entry = entriesByNode.get(event.target.closest(".enhanced-clipboard-object"));
        const additive = event.ctrlKey || event.metaKey;
        const corner = event.target.closest("[data-resize-corner]")?.dataset.resizeCorner;
        const type = event.button === 2 ? "box" : event.button === 0 && !spaceDown && entry
          ? (corner ? "resize" : "move")
          : "pan";
        if (type === "move") {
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
        if (type === "move") {
          drag.positions = Array.from(selected, (item) => ({ item, x: item.x, y: item.y }));
        } else if (type === "resize") {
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
        if (entry.file) {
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
        if (fromTop) entry.y = size.y + size.height - nodes.get(entry).offsetHeight;
        position(entry);
      }

      function updateDrag(event) {
        if (drag?.id !== event.pointerId) return;
        const dx = event.clientX - drag.clientX;
        const dy = event.clientY - drag.clientY;
        if (!drag.moved && Math.hypot(dx, dy) < 3) return;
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
        }
      }

      viewport.addEventListener("pointermove", updateDrag);
      viewport.addEventListener("pointerup", (event) => {
        if (drag?.id !== event.pointerId) return;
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
        if (drag?.id === event.pointerId && drag.type === "box") select(drag.initialSelection);
      });
      viewport.addEventListener("lostpointercapture", (event) => {
        if (drag?.id !== event.pointerId) return;
        drag = undefined;
        marquee.hidden = true;
        delete viewport.dataset.panning;
      });
      viewport.addEventListener("dblclick", (event) => {
        const target = viewport.ownerDocument.elementFromPoint(event.clientX, event.clientY);
        if (target?.closest(".enhanced-clipboard-text") && target !== editing?.editor) {
          editText(entriesByNode.get(target.closest(".enhanced-clipboard-object")), true);
        }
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
          select([]);
        } else if (selected.size === 1 && event.key === "F2") {
          const entry = selected.values().next().value;
          if (!entry.file) {
            event.preventDefault();
            editText(entry, true);
          }
        } else if (selected.size && (event.key === "Delete" || event.key === "Backspace") && !drag) {
          event.preventDefault();
          removeSelected();
        } else if (selected.size && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
          event.preventDefault();
          const entry = Array.from(selected).at(-1);
          const rect = nodes.get(entry).getBoundingClientRect();
          openMenu(entry, rect.left, rect.bottom);
        } else if (selected.size && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c") {
          event.preventDefault();
          if (!event.repeat) void copyEntry(Array.from(selected).at(-1));
        }
      });
      viewport.addEventListener("keyup", (event) => {
        if (event.code === "Space") spaceDown = false;
      });
      viewport.addEventListener("blur", () => { spaceDown = false; });

      function paste(event) {
        if (event.target === editing?.editor) return;
        const data = event.clipboardData;
        if (!data) return;
        event.preventDefault();
        const incoming = Array.from(data.files)
          .filter((file) => file.type.startsWith("image/"))
          .map((file) => ({ file, url: URL.createObjectURL(file) }));
        const text = data.getData("text/plain");
        if (text) incoming.push({ text });
        if (!incoming.length) {
          api.notify("剪贴板中没有可粘贴的图片或文本");
          return;
        }
        const point = center();
        const at = pastePoint ?? toWorld(point.x, point.y);
        let x = at.x;
        let y = at.y;
        for (const [index, entry] of incoming.entries()) {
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

      const fitBtn = button("", "适应全部内容", fit);
      fitBtn.title = "适应全部内容";
      fitBtn.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
      const zoomReadout = button("", "重置缩放到 100%", () => zoomAt(1));
      tools.append(
        button("−", "缩小", () => zoomAt(camera.zoom / 1.25)),
        zoomReadout,
        button("+", "放大", () => zoomAt(camera.zoom * 1.25)),
        fitBtn,
      );
      const menuEdit = button("编辑文字", "编辑文字", () => {
        const entry = menuEntry;
        closeMenu();
        editText(entry);
      });
      const menuCopy = button("复制此元素", "复制此元素", () => {
        if (menuEntry) void copyEntry(menuEntry);
        closeMenu();
        viewport.focus({ preventScroll: true });
      });
      const menuRemove = button("删除", "删除所选元素", () => {
        closeMenu();
        removeSelected();
      });
      for (const item of [menuEdit, menuCopy, menuRemove]) item.setAttribute("role", "menuitem");
      menu.append(menuEdit, menuCopy, menuRemove);
      menu.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          closeMenu();
          viewport.focus({ preventScroll: true });
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const items = [menuEdit, menuCopy, menuRemove].filter((item) => !item.hidden);
          const step = event.key === "ArrowDown" ? 1 : -1;
          items[(items.indexOf(menu.ownerDocument.activeElement) + step + items.length) % items.length].focus();
        } else if (event.key === "Tab") {
          closeMenu();
        }
      });
      function dismissMenu(event) {
        if (!menu.hidden && !menu.contains(event.target)) closeMenu();
      }
      const toolbar = element("div", "enhanced-clipboard-toolbar");
      toolbar.append(tools);
      viewport.addEventListener("paste", paste);
      viewport.append(scene, hint, marquee);
      panel.append(viewport, overview.control, toolbar, menu);
      container.append(panel);
      for (const entry of entries) mount(entry);
      hint.hidden = entries.length > 0;
      refreshCamera();
      return () => {
        if (typeof offTheme === "function") offTheme();
        finishEdit(true);
        overview.dispose();
        viewport.removeEventListener("paste", paste);
        closeMenu();
      };
    },
  });
  return () => {
    for (const entry of entries) {
      if (entry.url) URL.revokeObjectURL(entry.url);
    }
  };
};
