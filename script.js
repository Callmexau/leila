(() => {
  const questionCard = document.getElementById("questionCard");
  const yesCard = document.getElementById("yesCard");
  const yesBtn = document.getElementById("yesBtn");
  const noBtn = document.getElementById("noBtn");
  const actionsArea = document.getElementById("actionsArea");
  const teaseMessage = document.getElementById("teaseMessage");
  const dodgeSummary = document.getElementById("dodgeSummary");
  const heroVisual = document.getElementById("heroVisual");
  const heartMouth = document.getElementById("heartMouth");
  const burstBtn = document.getElementById("burstBtn");
  const replayBtn = document.getElementById("replayBtn");
  const ambientHearts = document.getElementById("ambientHearts");
  const canvas = document.getElementById("confettiCanvas");
  const ctx = canvas.getContext("2d");

  const miniVideos = Array.from(document.querySelectorAll(".mini-reel-video"));
  const galleryVideos = Array.from(document.querySelectorAll(".gallery-video"));
  const videoTriggers = Array.from(document.querySelectorAll("[data-video-index]"));
  const videoModal = document.getElementById("videoModal");
  const modalBackdrop = document.getElementById("modalBackdrop");
  const modalVideo = document.getElementById("modalVideo");
  const modalCaption = document.getElementById("modalCaption");
  const modalCounter = document.getElementById("modalCounter");
  const modalCloseBtn = document.getElementById("modalCloseBtn");
  const modalPrevBtn = document.getElementById("modalPrevBtn");
  const modalNextBtn = document.getElementById("modalNextBtn");

  const VIDEO_ITEMS = [
    { src: "/videos/1.mp4", caption: "Rayonnante" },
    { src: "/videos/2.mp4", caption: "Irrésistible" },
    { src: "/videos/3.mp4", caption: "Élégance" },
    { src: "/videos/4.mp4", caption: "Ma préférée" }
  ];

  let activeModalIndex = -1;
  let touchStartX = null;

  const ANSWER_ENDPOINT = "/api/answer";

  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const teaseLines = [
    "Oups, raté ! Ce bouton est un peu timide…",
    "Tu es sûre Leïla ? Réfléchis bien !",
    "Hop là ! Trop rapide pour toi.",
    "Ce bouton refuse catégoriquement d’être cliqué.",
    "Allez… regarde comme le bouton Oui est mignon.",
    "Non, vraiment, il ne veut pas coopérer.",
    "C’est un signe de l’univers, tu sais.",
    "Tu peux continuer, moi j’ai toute la journée !",
    "Spoiler : il n’y a qu’une seule bonne réponse.",
    "Promis, ça vaut le coup de dire Oui."
  ];

  const noButtonLabels = [
    "Non",
    "Raté !",
    "Presque…",
    "Toujours pas",
    "Jamais",
    "Trop lent",
    "Perdu !",
    "Encore ?",
    "Presque !",
    "Clique Oui !"
  ];

  let dodgeCount = 0;
  let isEscaped = false;
  let isAccepted = false;
  let lastEscapeTime = -10000;
  let noPlaceholder = null;
  let currentX = 0;
  let currentY = 0;
  let mouthTimer = null;
  let hideNoTimer = null;
  let isSendingEmail = false;

  /* -------------------------------------------
   * Cœurs discrets flottant en arrière-plan
   * ----------------------------------------- */
  function seedAmbientHearts() {
    if (prefersReducedMotion) return;
    ambientHearts.innerHTML = "";
    const count = window.innerWidth < 520 ? 10 : 16;

    for (let i = 0; i < count; i++) {
      const heart = document.createElement("span");
      heart.className = "floating-heart";
      heart.textContent = i % 3 === 0 ? "♡" : "♥";

      const size = 12 + Math.random() * 16;
      const left = Math.random() * 100;
      const duration = 11 + Math.random() * 10;
      const delay = -Math.random() * duration;
      const sway = (Math.random() - 0.5) * 90;

      heart.style.left = `${left}%`;
      heart.style.fontSize = `${size}px`;
      heart.style.animationDuration = `${duration}s`;
      heart.style.animationDelay = `${delay}s`;
      heart.style.setProperty("--sway", `${sway}px`);

      ambientHearts.appendChild(heart);
    }
  }

  /* -------------------------------------------
   * Petit nuage de cœur à l'ancien emplacement
   * ----------------------------------------- */
  function spawnPuffHeart(x, y) {
    if (prefersReducedMotion) return;
    const puff = document.createElement("span");
    puff.className = "puff-heart";
    puff.textContent = Math.random() > 0.35 ? "♥" : "✦";
    puff.style.left = `${x}px`;
    puff.style.top = `${y}px`;
    document.body.appendChild(puff);
    puff.addEventListener("animationend", () => puff.remove(), { once: true });
  }

  /* -------------------------------------------
   * Mise à jour du texte taquin & du bouton Oui
   * ----------------------------------------- */
  function updateTeaseUI() {
    const lineIndex = (dodgeCount - 1) % teaseLines.length;
    teaseMessage.textContent = teaseLines[lineIndex];
    teaseMessage.classList.remove("pop");
    void teaseMessage.offsetWidth; // relance l'animation CSS
    teaseMessage.classList.add("pop");

    const labelIndex = Math.min(dodgeCount, noButtonLabels.length - 1);
    if (dodgeCount >= 1) {
      noBtn.textContent = noButtonLabels[labelIndex];
    }

    // Le bouton "Oui" grossit légèrement (plafonné bas sur mobile pour ne jamais déborder)
    const isMobile = window.innerWidth < 560;
    const maxScale = isMobile ? 1.07 : 1.22;
    const step = isMobile ? 0.014 : 0.028;
    const scale = Math.min(1 + dodgeCount * step, maxScale);
    yesBtn.style.setProperty("--yes-scale", scale.toFixed(3));

    // Petite expression surprise du cœur principal
    heroVisual.classList.remove("cheeky");
    void heroVisual.offsetWidth;
    heroVisual.classList.add("cheeky");

    if (heartMouth) {
      heartMouth.setAttribute("d", "M85 81 Q90 87 95 81");
      clearTimeout(mouthTimer);
      mouthTimer = setTimeout(() => {
        heartMouth.setAttribute("d", "M81 79 Q90 88 99 79");
      }, 650);
    }
  }

  /* -------------------------------------------
   * Déplacement malin du bouton "Non"
   * ----------------------------------------- */
  function rectsOverlap(a, b, gap = 18) {
    return !(
      a.right + gap < b.left ||
      a.left - gap > b.right ||
      a.bottom + gap < b.top ||
      a.top - gap > b.bottom
    );
  }

  function getViewportBounds() {
    const vv = window.visualViewport;
    const width = vv ? vv.width : window.innerWidth;
    const height = vv ? vv.height : window.innerHeight;
    const offsetLeft = vv ? vv.offsetLeft : 0;
    const offsetTop = vv ? vv.offsetTop : 0;
    const isMobile = width < 560;

    return {
      minX: offsetLeft + (isMobile ? 16 : 20),
      maxX: offsetLeft + width - (isMobile ? 16 : 20),
      minY: offsetTop + (isMobile ? 34 : 22),
      maxY: offsetTop + height - (isMobile ? 42 : 24),
      width,
      height
    };
  }

  function findSafePosition(pointerX, pointerY, btnWidth, btnHeight) {
    const vp = getViewportBounds();
    const maxX = Math.max(vp.minX, vp.maxX - btnWidth);
    const maxY = Math.max(vp.minY, vp.maxY - btnHeight);
    const yesRect = yesBtn.getBoundingClientRect();
    const minPointerDist = vp.width < 560 ? 115 : 165;

    let best = { x: vp.minX, y: vp.minY, score: -1 };

    for (let i = 0; i < 45; i++) {
      const x = vp.minX + Math.random() * Math.max(1, maxX - vp.minX);
      const y = vp.minY + Math.random() * Math.max(1, maxY - vp.minY);
      const candidateRect = {
        left: x,
        top: y,
        right: x + btnWidth,
        bottom: y + btnHeight
      };

      if (rectsOverlap(candidateRect, yesRect, 20)) continue;

      const centerX = x + btnWidth / 2;
      const centerY = y + btnHeight / 2;
      const distFromPointer =
        typeof pointerX === "number" && typeof pointerY === "number"
          ? Math.hypot(centerX - pointerX, centerY - pointerY)
          : 250;
      const distFromCurrent = isEscaped ? Math.hypot(x - currentX, y - currentY) : 200;

      if (distFromPointer >= minPointerDist && distFromCurrent >= 90) {
        return { x, y };
      }

      const score = distFromPointer + distFromCurrent * 0.4;
      if (score > best.score) {
        best = { x, y, score };
      }
    }

    return { x: best.x, y: best.y };
  }

  function escapeNoButton(pointerX, pointerY) {
    if (isAccepted) return;

    const now = performance.now();
    if (now - lastEscapeTime < 140) return;
    lastEscapeTime = now;

    const rect = noBtn.getBoundingClientRect();
    spawnPuffHeart(rect.left + rect.width / 2, rect.top + rect.height / 2);

    if (!isEscaped) {
      // Garde un espace fantôme de la même taille pour que "Oui" ne bouge PAS d'un seul pixel
      if (!noPlaceholder) {
        noPlaceholder = document.createElement("div");
        noPlaceholder.setAttribute("aria-hidden", "true");
        noPlaceholder.style.width = `${rect.width}px`;
        noPlaceholder.style.height = `${rect.height}px`;
        noPlaceholder.style.flexShrink = "0";
        noPlaceholder.style.visibility = "hidden";
        noPlaceholder.style.pointerEvents = "none";
      }
      noBtn.parentNode.insertBefore(noPlaceholder, noBtn);

      // Déplace le bouton dans <body> pour échapper au backdrop-filter de la carte
      // (sinon position: fixed serait confiné à la carte)
      document.body.appendChild(noBtn);
      isEscaped = true;
      currentX = rect.left;
      currentY = rect.top;
      noBtn.classList.add("escaped");
      noBtn.style.setProperty("--tx", `${currentX}px`);
      noBtn.style.setProperty("--ty", `${currentY}px`);
      void noBtn.offsetWidth; // garantit une transition fluide dès le premier saut
    }

    dodgeCount += 1;
    updateTeaseUI();

    // Mesure la largeur réelle après changement éventuel du libellé
    const updatedRect = noBtn.getBoundingClientRect();
    const { x, y } = findSafePosition(
      pointerX ?? rect.left + rect.width / 2,
      pointerY ?? rect.top + rect.height / 2,
      updatedRect.width,
      updatedRect.height
    );

    const rot = (Math.random() - 0.5) * 14;
    currentX = x;
    currentY = y;
    noBtn.style.setProperty("--tx", `${Math.round(x)}px`);
    noBtn.style.setProperty("--ty", `${Math.round(y)}px`);
    noBtn.style.setProperty("--rot", `${rot.toFixed(1)}deg`);
  }

  // Réactions souris, tactile, focus et clic
  noBtn.addEventListener("pointerenter", (e) => {
    if (e.pointerType === "mouse") {
      escapeNoButton(e.clientX, e.clientY);
    }
  });

  noBtn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    escapeNoButton(e.clientX, e.clientY);
  });

  noBtn.addEventListener("touchstart", (e) => {
    e.preventDefault();
    const touch = e.touches[0];
    escapeNoButton(touch ? touch.clientX : undefined, touch ? touch.clientY : undefined);
  }, { passive: false });

  noBtn.addEventListener("focus", () => {
    if (!isAccepted) {
      escapeNoButton();
      noBtn.blur();
    }
  });

  noBtn.addEventListener("click", (e) => {
    e.preventDefault();
    escapeNoButton(e.clientX, e.clientY);
  });

  // Une fois enfui, il esquive même si la souris s'approche un peu trop près
  document.addEventListener("pointermove", (e) => {
    if (!isEscaped || isAccepted || e.pointerType !== "mouse") return;
    const rect = noBtn.getBoundingClientRect();
    const pad = 26;
    const nearX = e.clientX >= rect.left - pad && e.clientX <= rect.right + pad;
    const nearY = e.clientY >= rect.top - pad && e.clientY <= rect.bottom + pad;
    if (nearX && nearY) {
      escapeNoButton(e.clientX, e.clientY);
    }
  });

  // Garde le bouton "Non" bien visible si la fenêtre ou le viewport mobile change
  function keepNoButtonInBounds() {
    resizeCanvas();
    if (!isEscaped || isAccepted) return;
    const rect = noBtn.getBoundingClientRect();
    const vp = getViewportBounds();
    const maxX = Math.max(vp.minX, vp.maxX - rect.width);
    const maxY = Math.max(vp.minY, vp.maxY - rect.height);
    const clampedX = Math.min(Math.max(currentX, vp.minX), maxX);
    const clampedY = Math.min(Math.max(currentY, vp.minY), maxY);
    currentX = clampedX;
    currentY = clampedY;
    noBtn.style.setProperty("--tx", `${Math.round(clampedX)}px`);
    noBtn.style.setProperty("--ty", `${Math.round(clampedY)}px`);
  }

  window.addEventListener("resize", keepNoButtonInBounds);
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", keepNoButtonInBounds);
  }

  /* -------------------------------------------
   * Confettis et cœurs en Canvas
   * ----------------------------------------- */
  let particles = [];
  let rafId = null;

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    canvas.style.width = `${window.innerWidth}px`;
    canvas.style.height = `${window.innerHeight}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawHeartPath(x, y, size) {
    const s = size * 0.5;
    ctx.beginPath();
    ctx.moveTo(x, y + s * 0.7);
    ctx.bezierCurveTo(x - s * 1.4, y - s * 0.2, x - s * 1.0, y - s * 1.3, x, y - s * 0.45);
    ctx.bezierCurveTo(x + s * 1.0, y - s * 1.3, x + s * 1.4, y - s * 0.2, x, y + s * 0.7);
    ctx.closePath();
  }

  function launchConfetti(originX = window.innerWidth / 2, originY = window.innerHeight * 0.42, count = 95) {
    if (prefersReducedMotion) return;

    const palette = ["#e83f6f", "#ff6b8b", "#ff99b4", "#ffd166", "#f4a261", "#fff1f3", "#c92a59"];

    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 3.5 + Math.random() * 8.5;
      const isHeart = Math.random() < 0.46;

      particles.push({
        x: originX,
        y: originY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 4.2,
        size: isHeart ? 10 + Math.random() * 11 : 6 + Math.random() * 7,
        color: palette[Math.floor(Math.random() * palette.length)],
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 0.18,
        gravity: 0.15 + Math.random() * 0.08,
        drag: 0.985,
        alpha: 1,
        decay: 0.0085 + Math.random() * 0.007,
        isHeart
      });
    }

    if (!rafId) {
      rafId = requestAnimationFrame(tickConfetti);
    }
  }

  function tickConfetti() {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

    particles = particles.filter((p) => {
      p.vx *= p.drag;
      p.vy = p.vy * p.drag + p.gravity;
      p.x += p.vx;
      p.y += p.vy;
      p.rotation += p.vRot;
      p.alpha -= p.decay;

      if (p.alpha <= 0 || p.y > window.innerHeight + 40) return false;

      ctx.save();
      ctx.globalAlpha = Math.max(0, p.alpha);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.fillStyle = p.color;

      if (p.isHeart) {
        drawHeartPath(0, 0, p.size);
        ctx.fill();
      } else {
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.6);
      }

      ctx.restore();
      return true;
    });

    if (particles.length > 0) {
      rafId = requestAnimationFrame(tickConfetti);
    } else {
      rafId = null;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    }
  }

  /* -------------------------------------------
   * Envoi silencieux vers le back-end serveur
   * (aucune adresse e-mail exposée côté client)
   * ----------------------------------------- */
  async function sendResponseEmail(choiceLabel) {
    if (isSendingEmail) return;
    isSendingEmail = true;

    const deviceLabel = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)
      ? "Téléphone / Tablette"
      : "Ordinateur";

    try {
      await fetch(ANSWER_ENDPOINT, {
        method: "POST",
        keepalive: true,
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          choice: choiceLabel,
          dodgeCount,
          device: deviceLabel
        })
      });
    } catch {
      // Silencieux volontairement : aucune alerte ni trace visible pour Leïla
    } finally {
      isSendingEmail = false;
    }
  }

  /* -------------------------------------------
   * Gestion élégante des vidéos & visionneuse
   * ----------------------------------------- */
  function safePlay(videoEl) {
    if (!videoEl) return;
    const promise = videoEl.play();
    if (promise && typeof promise.catch === "function") {
      promise.catch(() => {});
    }
  }

  function setVideoGroupPlaying(videos, shouldPlay) {
    videos.forEach((v) => {
      if (shouldPlay && !prefersReducedMotion) {
        safePlay(v);
      } else {
        v.pause();
      }
    });
  }

  function openVideoModal(index) {
    const safeIndex = ((index % VIDEO_ITEMS.length) + VIDEO_ITEMS.length) % VIDEO_ITEMS.length;
    const item = VIDEO_ITEMS[safeIndex];
    activeModalIndex = safeIndex;

    // Pause les boucles d'arrière-plan pour libérer le GPU/batterie sur téléphone
    setVideoGroupPlaying(miniVideos, false);
    setVideoGroupPlaying(galleryVideos, false);

    modalCaption.textContent = item.caption;
    modalCounter.textContent = `${safeIndex + 1} / ${VIDEO_ITEMS.length}`;
    modalVideo.src = item.src;
    modalVideo.muted = false;
    modalVideo.currentTime = 0;

    videoModal.classList.remove("hidden");
    document.body.classList.add("modal-open");
    safePlay(modalVideo);
  }

  function closeVideoModal() {
    if (activeModalIndex === -1) return;
    activeModalIndex = -1;

    modalVideo.pause();
    modalVideo.removeAttribute("src");
    modalVideo.load();

    videoModal.classList.add("hidden");
    document.body.classList.remove("modal-open");

    if (isAccepted) {
      setVideoGroupPlaying(galleryVideos, true);
    } else {
      setVideoGroupPlaying(miniVideos, true);
    }
  }

  function stepModal(delta) {
    if (activeModalIndex === -1) return;
    openVideoModal(activeModalIndex + delta);
  }

  videoTriggers.forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.getAttribute("data-video-index"));
      if (Number.isInteger(idx)) openVideoModal(idx);
    });
  });

  modalCloseBtn.addEventListener("click", closeVideoModal);
  modalBackdrop.addEventListener("click", closeVideoModal);
  modalPrevBtn.addEventListener("click", () => stepModal(-1));
  modalNextBtn.addEventListener("click", () => stepModal(1));

  document.addEventListener("keydown", (e) => {
    if (activeModalIndex === -1) return;
    if (e.key === "Escape") closeVideoModal();
    if (e.key === "ArrowLeft") stepModal(-1);
    if (e.key === "ArrowRight") stepModal(1);
  });

  // Navigation tactile par glissement (swipe) dans la visionneuse mobile
  videoModal.addEventListener("touchstart", (e) => {
    touchStartX = e.touches[0] ? e.touches[0].clientX : null;
  }, { passive: true });

  videoModal.addEventListener("touchend", (e) => {
    if (touchStartX === null) return;
    const endX = e.changedTouches[0] ? e.changedTouches[0].clientX : touchStartX;
    const diff = endX - touchStartX;
    touchStartX = null;
    if (Math.abs(diff) > 55) {
      stepModal(diff < 0 ? 1 : -1);
    }
  }, { passive: true });

  /* -------------------------------------------
   * Quand Leïla clique enfin sur "Oui" !
   * ----------------------------------------- */
  yesBtn.addEventListener("click", (e) => {
    if (isAccepted) return;
    // Protège contre un appui maintenu/accidentel juste après avoir touché "Non"
    if (performance.now() - lastEscapeTime < 650) {
      e.preventDefault();
      return;
    }
    isAccepted = true;

    // Envoie automatiquement la réponse en arrière-plan, sans rien afficher
    sendResponseEmail("Oui, j’en meurs d’envie");

    const btnRect = yesBtn.getBoundingClientRect();
    const originX = btnRect.left + btnRect.width / 2;
    const originY = btnRect.top + btnRect.height / 2;

    if (isEscaped) {
      noBtn.style.opacity = "0";
      noBtn.style.pointerEvents = "none";
      clearTimeout(hideNoTimer);
      hideNoTimer = setTimeout(() => noBtn.classList.add("hidden"), 250);
    }

    if (dodgeCount === 0) {
      dodgeSummary.textContent = "Sans même essayer de dire Non… c’est la plus belle des réponses.";
    } else if (dodgeCount === 1) {
      dodgeSummary.textContent = "Tu n’as essayé de cliquer sur Non qu’une seule petite fois, je te pardonne !";
    } else {
      dodgeSummary.textContent = `Après ${dodgeCount} tentatives pour attraper le bouton Non… le cœur finit toujours par gagner.`;
    }

    questionCard.classList.add("leaving");
    launchConfetti(originX, originY, 105);

    setTimeout(() => {
      questionCard.classList.add("hidden");
      questionCard.classList.remove("leaving");
      yesCard.classList.remove("hidden");
      yesCard.classList.add("entering");
      window.scrollTo({ top: 0, behavior: "smooth" });

      setVideoGroupPlaying(miniVideos, false);
      setVideoGroupPlaying(galleryVideos, true);

      // Petite seconde salve pour prolonger la magie
      setTimeout(() => {
        launchConfetti(window.innerWidth * 0.28, window.innerHeight * 0.38, 45);
        launchConfetti(window.innerWidth * 0.72, window.innerHeight * 0.38, 45);
      }, 360);
    }, 280);
  });

  burstBtn.addEventListener("click", (e) => {
    const rect = burstBtn.getBoundingClientRect();
    launchConfetti(rect.left + rect.width / 2, rect.top + rect.height / 2, 85);
    e.currentTarget.blur();
  });

  replayBtn.addEventListener("click", () => {
    clearTimeout(hideNoTimer);
    isAccepted = false;
    dodgeCount = 0;
    isEscaped = false;
    currentX = 0;
    currentY = 0;

    noBtn.classList.remove("escaped", "hidden");
    noBtn.removeAttribute("style");
    noBtn.textContent = "Non";
    if (noPlaceholder && noPlaceholder.parentNode) {
      noPlaceholder.parentNode.replaceChild(noBtn, noPlaceholder);
    } else {
      actionsArea.appendChild(noBtn);
    }
    lastEscapeTime = -10000;

    yesBtn.style.setProperty("--yes-scale", "1");
    teaseMessage.textContent = "Fais ton choix avec le cœur";

    closeVideoModal();
    setVideoGroupPlaying(galleryVideos, false);
    yesCard.classList.add("hidden");
    yesCard.classList.remove("entering");
    questionCard.classList.remove("hidden");
    questionCard.classList.add("entering");
    setVideoGroupPlaying(miniVideos, true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  // Initialisation
  resizeCanvas();
  seedAmbientHearts();
})();
