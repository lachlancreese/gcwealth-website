// GC Wealth: menu, footer year, and the enquiry forms (contact, get started, newsletter).
// This adds steps, friendlier error messages, sending without leaving the page, and the bot check (Turnstile)
// that /api/enquiry requires.
document.documentElement.classList.add("js");

(() => {
  const btn = document.querySelector(".menu-btn");
  const links = document.getElementById("nav-links");
  if (btn && links) {
    btn.addEventListener("click", () => {
      const open = btn.getAttribute("aria-expanded") !== "true";
      btn.setAttribute("aria-expanded", String(open));
      links.classList.toggle("open", open);
    });
  }
  document.querySelectorAll(".sub-btn").forEach((b) => {
    b.addEventListener("click", () => {
      const li = b.closest(".has-sub");
      const open = !li.classList.contains("open");
      document.querySelectorAll(".has-sub.open").forEach((o) => { if (o !== li) { o.classList.remove("open"); o.querySelector(".sub-btn").setAttribute("aria-expanded", "false"); } });
      li.classList.toggle("open", open);
      b.setAttribute("aria-expanded", String(open));
    });
  });
  // Desktop hover menus. Opening is instant; closing waits a moment, and moving across to the next
  // heading waits a beat too, so cutting a corner on the way down to a link doesn't swap or shut the menu.
  const desk = matchMedia("(hover: hover) and (min-width: 1081px)");
  const subs = [...document.querySelectorAll(".has-sub")];
  const setOpen = (li, open) => { li.classList.toggle("open", open); li.querySelector(".sub-btn").setAttribute("aria-expanded", String(open)); };
  let closeT, switchT;
  subs.forEach((li) => {
    li.addEventListener("pointerenter", (e) => {
      if (e.pointerType !== "mouse" || !desk.matches) return;
      clearTimeout(closeT); clearTimeout(switchT);
      const go = () => { subs.forEach((o) => { if (o !== li) setOpen(o, false); }); setOpen(li, true); };
      if (subs.some((o) => o !== li && o.classList.contains("open"))) switchT = setTimeout(go, 150); else go();
    });
    li.addEventListener("pointerleave", (e) => {
      if (e.pointerType !== "mouse" || !desk.matches) return;
      clearTimeout(switchT);
      closeT = setTimeout(() => subs.forEach((o) => setOpen(o, false)), 400);
    });
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".has-sub")) subs.forEach((o) => { if (o.classList.contains("open")) setOpen(o, false); });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    document.querySelectorAll(".has-sub.open").forEach((o) => { o.classList.remove("open"); o.querySelector(".sub-btn").setAttribute("aria-expanded", "false"); });
    if (btn && btn.getAttribute("aria-expanded") === "true") { btn.click(); btn.focus(); }
  });
  document.querySelectorAll(".year").forEach((el) => { el.textContent = new Date().getFullYear(); });
})();

// Australian mobile, landline, 13/1300/1800, or an overseas number with + and country code.
// Keep in step with validPhone() in src/enquiry.js.
function validPhone(raw) {
  const n = String(raw).replace(/[\s().-]/g, "");
  return /^(?:\+?610?|0)[23478]\d{8}$/.test(n) || /^1[38]00\d{6}$/.test(n) || /^13\d{4}$/.test(n) || /^\+(?!61)[1-9]\d{7,14}$/.test(n);
}
const validEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s).trim());

function setError(input, message) {
  const id = input.id + "-error";
  let msg = document.getElementById(id);
  if (!message) {
    input.removeAttribute("aria-invalid");
    if (msg) msg.remove();
    return true;
  }
  input.setAttribute("aria-invalid", "true");
  if (!msg) {
    msg = document.createElement("p");
    msg.className = "field-error";
    msg.id = id;
    input.insertAdjacentElement("afterend", msg);
    input.setAttribute("aria-describedby", id);
  }
  msg.textContent = message;
  return false;
}

function checkFields(scope) {
  let first = null;
  scope.querySelectorAll("input, textarea, select").forEach((el) => {
    if (el.closest(".hp") || el.type === "hidden" || el.type === "radio" || el.disabled) return;
    let message = "";
    const value = el.type === "checkbox" ? el.checked : el.value.trim();
    if (el.required && !value) {
      message = el.type === "checkbox" ? "Please tick this box to continue." : "Please fill this in.";
    } else if (el.type === "email" && value && !validEmail(value)) {
      message = "Enter an email address like name@example.com.";
    } else if (el.type === "tel" && value && !validPhone(value)) {
      message = "Enter an Australian phone number, like 0412 345 678.";
    }
    if (!setError(el, message) && !first) first = el;
  });
  if (first) first.focus();
  return !first;
}

// Form parts that depend on an earlier choice: data-when="name=value1,value2". Until a matching option is picked
// they're hidden and their fields disabled, so they're skipped by the checks and not sent.
document.querySelectorAll("form").forEach((form) => {
  const parts = [...form.querySelectorAll("[data-when]")];
  if (!parts.length) return;
  const update = () => {
    parts.forEach((el) => {
      const [name, values] = el.dataset.when.split("=");
      const picked = form.querySelector(`input[name="${name}"]:checked`);
      el.hidden = !picked || !values.split(",").includes(picked.value);
    });
    form.querySelectorAll("[data-when] input, [data-when] select, [data-when] textarea, [data-when] button").forEach((c) => {
      c.disabled = !!c.closest("[data-when][hidden]");
    });
  };
  form.addEventListener("change", (e) => { if (e.target.type === "radio") update(); });
  update();
});

// Bot check: Cloudflare Turnstile, loaded only once someone starts using a form. Most people never see it; if
// Cloudflare isn't sure about a visitor, a tick box appears at the end of the form.
// botCheck.token(form) gives a one-use token, or "" if the check couldn't run (the server then explains what to do).
const botCheck = (() => {
  const sitekey = document.currentScript.dataset.turnstile;
  const checks = new Map();
  let script;
  const load = () => (script ||= new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.onload = () => resolve(!!window.turnstile);
    s.onerror = () => { s.remove(); script = null; resolve(false); };
    document.head.appendChild(s);
  }));
  const start = (form) => {
    if (checks.has(form)) return checks.get(form);
    const check = { token: "", failed: false, asking: false, waiting: null };
    checks.set(form, check);
    const settle = (token) => {
      check.token = token;
      check.failed = !token;
      if (check.waiting) { check.waiting(token); check.waiting = null; }
    };
    load().then((ok) => {
      if (!ok) { checks.delete(form); settle(""); return; }
      const box = document.createElement("div");
      box.className = "full";   // across both columns of the form
      form.appendChild(box);
      check.id = window.turnstile.render(box, {
        sitekey, theme: "light", appearance: "interaction-only", size: "flexible", "response-field": false,
        callback: settle,
        "error-callback": () => { settle(""); return true; },
        "expired-callback": () => { check.token = ""; window.turnstile.reset(check.id); },
        "before-interactive-callback": () => { check.asking = true; },
        "after-interactive-callback": () => { check.asking = false; },
      });
    });
    return check;
  };
  document.querySelectorAll("form[data-ajax]").forEach((form) => form.addEventListener("focusin", () => start(form), { once: true }));
  return {
    token(form, onAsk) {
      const check = start(form);
      if (check.token) return Promise.resolve(check.token);
      if (check.failed && check.id !== undefined) { check.failed = false; window.turnstile.reset(check.id); }
      return new Promise((resolve) => {
        const timer = setInterval(() => {
          if (check.asking) { if (onAsk) onAsk(); return; }   // give them as long as they need to tick the box
          if (Date.now() > end) finish("");
        }, 500);
        const end = Date.now() + 12000;
        const finish = (token) => { clearInterval(timer); check.waiting = null; resolve(token); };
        check.waiting = finish;
      });
    },
    // Each token works once, so get a fresh one after every send.
    used(form) {
      const check = checks.get(form);
      if (check && check.id !== undefined) { check.token = ""; check.failed = false; window.turnstile.reset(check.id); }
    },
  };
})();

document.querySelectorAll("form[data-ajax]").forEach((form) => {
  const status = form.querySelector(".form-status");
  const steps = [...form.querySelectorAll(".step")];
  const stepper = form.parentElement.querySelector(".stepper");
  let current = 0;

  const show = (i) => {
    current = i;
    steps.forEach((s, n) => { s.hidden = n !== i; });
    if (stepper) {
      [...stepper.children].forEach((li, n) => {
        li.classList.toggle("done", n < i);
        li.classList.toggle("current", n === i);
        if (n === i) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
      });
    }
  };
  if (steps.length > 1) {
    show(0);
    form.querySelectorAll("[data-next]").forEach((b) => b.addEventListener("click", () => {
      if (!checkFields(steps[current])) return;
      show(current + 1);
      const h = steps[current].querySelector("h2");
      if (h) { h.setAttribute("tabindex", "-1"); h.focus(); }
    }));
    form.querySelectorAll("[data-back]").forEach((b) => b.addEventListener("click", () => show(current - 1)));
    // Picking an answer on the first step moves straight on.
    steps[0].querySelectorAll('input[type="radio"]').forEach((r) => r.addEventListener("change", () => {
      if (r.name === "goal") setTimeout(() => form.querySelector("[data-next]").click(), 150);
    }));
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!checkFields(form)) return;
    const button = form.querySelector('button[type="submit"]');
    const label = button.innerHTML;
    button.disabled = true;
    button.textContent = "Sending…";
    if (status) { status.textContent = ""; status.className = "form-status"; }
    try {
      const body = new FormData(form);
      body.set("cf-turnstile-response", await botCheck.token(form, () => {
        if (status) status.textContent = "Please tick the box below to show you're not a robot.";
      }));
      if (status) status.textContent = "";
      const res = await fetch(form.action, { method: "POST", body, headers: { Accept: "application/json" } });
      botCheck.used(form);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || "Your message didn't send.");
      if (form.dataset.done) { window.location.href = form.dataset.done; return; }
      form.reset();
      if (status && form.dataset.download) {
        status.className = "form-status ok";
        status.textContent = "Done. We've emailed you the guide. ";
        const a = document.createElement("a");
        a.href = form.dataset.download;
        a.textContent = "Download it now";
        status.appendChild(a);
      } else if (status) { status.textContent = "Thanks, you're on the list."; status.className = "form-status ok"; }
    } catch (err) {
      if (status) {
        status.textContent = `${err.message} Please try again, or call ${form.dataset.phone || "us"}.`;
        status.className = "form-status error";
      }
    } finally {
      button.disabled = false;
      button.innerHTML = label;
    }
  });
});

// Get started can be opened from a calculator with ?goal=...&amount=... to save the visitor retyping.
(() => {
  const form = document.getElementById("start-form");
  if (!form) return;
  const q = new URLSearchParams(location.search);
  const goal = q.get("goal"), amount = q.get("amount"), broker = q.get("broker");
  // From a broker's profile: "Talk to Steven" passes ?broker=steven-shaw, which is sent with the enquiry.
  let names = {};
  try { names = JSON.parse(form.elements.broker.dataset.names || "{}"); } catch (e) {}
  if (broker && Object.prototype.hasOwnProperty.call(names, broker)) {
    form.elements.broker.value = names[broker];
    const lede = document.querySelector(".lede");
    if (lede) lede.textContent = `Three quick steps. Tell us what you're planning and ${form.elements.broker.value.split(" ")[0]} will be in touch to talk it through.`;
  }
  if (goal) {
    const radio = [...form.querySelectorAll('input[name="goal"]')].find((r) => r.value === goal);
    if (radio) radio.checked = true;
  }
  if (amount) {
    const opt = [...form.querySelectorAll("#s-amount option")].find((o) => o.textContent === amount);
    if (opt) opt.selected = true;
  }

  // Contact a broker straight away (data/team.json "direct"): by the goal picked, or the broker they came from.
  // Starting a call, text or email here also sends the visitor's details to the office, so there's a record of
  // who contacted whom.
  const panel = form.querySelector("[data-direct]");
  const goBox = form.querySelector("[data-go]");
  if (!panel || !goBox) return;
  let direct = { goals: {}, people: {} };
  try { direct = JSON.parse(panel.dataset.direct || "{}"); } catch (e) {}
  const list = panel.querySelector("[data-direct-list]");
  const said = panel.querySelector("[data-direct-status]");
  const logged = new Set();
  const TOPICS = {
    "Buy my first home": "buying my first home", "Buy my next home": "buying my next home",
    "Buy an investment property": "buying an investment property", "Refinance": "refinancing", "Build a home": "building a home",
    "Commercial or business finance": "commercial or business finance", "Borrow through my SMSF": "borrowing through my SMSF",
    "Vehicle or equipment finance": "vehicle or equipment finance",
  };
  const picked = () => (form.querySelector('input[name="goal"]:checked') || {}).value || "";
  const who = () => ((broker && direct.people[broker]) ? [broker] : (direct.goals[picked()] || [])).filter((x) => direct.people[x]);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
  const card = (slug) => {
    const p = direct.people[slug];
    const li = el("li", "direct-card");
    const img = new Image(72, 90);
    img.src = p.photo; img.alt = ""; img.loading = "lazy";
    const body = el("div");
    const row = el("div", "btn-row");
    const link = (method, label, href, cls) => {
      const a = el("a", cls, label);
      a.href = href; a.dataset.method = method; a.dataset.slug = slug;
      return a;
    };
    row.append(
      link("Call", `Call ${p.first}`, `tel:${p.tel}`, "btn btn-small"),
      link("Text", `Text ${p.first}`, `sms:${p.tel}`, "btn btn-small btn-ghost"),
      link("Email", p.own_email ? `Email ${p.first}` : "Email our office", `mailto:${p.email}`, "btn btn-small btn-ghost"));
    body.append(el("h3", "", p.name), el("p", "person-role", p.role), el("p", "direct-number", p.phone), row);
    li.append(img, body);
    return li;
  };
  const render = () => {
    const slugs = who();
    goBox.hidden = !slugs.length;
    if (!slugs.length) {
      const viaForm = form.querySelector('input[name="go"][value="form"]');
      if (!viaForm.checked) { viaForm.checked = true; viaForm.dispatchEvent(new Event("change", { bubbles: true })); }
      return;
    }
    const firsts = slugs.map((x) => direct.people[x].first).join(" or ");
    form.querySelector('[data-go-label="form"]').textContent = slugs.length === 1 ? `Have ${firsts} contact me` : "Have a broker contact me";
    form.querySelector('[data-go-label="direct"]').textContent = `Contact ${firsts} myself now`;
    list.replaceChildren(...slugs.map(card));
    said.textContent = "";
  };
  form.addEventListener("change", (e) => { if (e.target.name === "goal") render(); });
  render();

  list.addEventListener("click", (e) => {
    const a = e.target.closest("a[data-method]");
    if (!a) return;
    // Name, mobile, email and the consent box first, so the office record is complete.
    if (!checkFields(panel.closest(".step"))) { e.preventDefault(); return; }
    const p = direct.people[a.dataset.slug];
    const name = (form.elements.name.value || "").replace(/[^\p{L}\p{M}' -]/gu, "").trim().slice(0, 40);
    const topic = TOPICS[picked()] || "my finances";
    const text = `Hi ${p.first}, ` + (name ? `it's ${name}. ` : "") +
      `I found you on the GC Wealth website and I'd like to talk about ${topic}. When's a good time for a quick chat?`;
    if (a.dataset.method === "Text") a.href = `sms:${p.tel}?&body=${encodeURIComponent(text)}`;
    if (a.dataset.method === "Email") {
      const body = `Hi ${p.first},\n\nI found you on the GC Wealth website and I'd like to talk about ${topic}.\n\nThanks,\n${name}`;
      a.href = `mailto:${p.email}?subject=${encodeURIComponent("Enquiry from the GC Wealth website")}&body=${encodeURIComponent(body)}`;
    }
    const key = a.dataset.slug + a.dataset.method;
    if (!logged.has(key)) {
      logged.add(key);
      const data = new FormData(form);
      data.set("direct", a.dataset.method);
      data.set("broker", p.name);
      botCheck.token(form).then((token) => {
        data.set("cf-turnstile-response", token);
        const sending = fetch(form.action, { method: "POST", body: data, headers: { Accept: "application/json" }, keepalive: true });
        botCheck.used(form);
        return sending;
      }).catch(() => {});
    }
    said.className = "form-status ok";
    said.textContent = `Thanks. We've let our office know you're contacting ${p.first}. If you can't get through, try another option or call ${form.dataset.phone}.`;
  });
})();

// Team page: "Who should I talk to?" shows the brokers who focus on the chosen need.
(() => {
  const box = document.querySelector("[data-matcher]");
  if (!box) return;
  box.hidden = false;
  const note = box.querySelector(".match-note");
  box.addEventListener("change", (e) => {
    if (e.target.name !== "need") return;
    let shown;
    box.querySelectorAll(".match").forEach((m) => { m.hidden = m.dataset.need !== e.target.value; if (!m.hidden) shown = m; });
    note.hidden = false;
    // On a phone the results can sit below the options; bring them into view.
    if (shown && shown.getBoundingClientRect().top > window.innerHeight - 120) {
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      shown.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
    }
  });
})();

// Homepage skyline: on a desktop, the layers shift at different depths as the cursor moves.
(() => {
  const hero = document.querySelector(".hero");
  const layers = hero ? [...hero.querySelectorAll(".coast .layer")] : [];
  if (!layers.length) return;
  if (!window.matchMedia("(pointer: fine)").matches || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let frame = 0, mx = 0, my = 0;
  const apply = () => {
    frame = 0;
    layers.forEach((el) => {
      const d = parseFloat(el.dataset.depth) || 0;
      // Towers only move sideways so they stay on the waterline; the sky drifts a little up and down too.
      el.style.transform = `translate(${(-mx * d * 14).toFixed(2)}px, ${d < 0.5 ? (-my * 6 * (1 - d)).toFixed(2) : 0}px)`;
    });
  };
  hero.addEventListener("pointermove", (e) => {
    const r = hero.getBoundingClientRect();
    mx = ((e.clientX - r.left) / r.width - 0.5) * 2;
    my = ((e.clientY - r.top) / r.height - 0.5) * 2;
    if (!frame) frame = requestAnimationFrame(apply);
  });
  hero.addEventListener("pointerleave", () => { mx = 0; my = 0; if (!frame) frame = requestAnimationFrame(apply); });
})();

// Broker profiles: "Get in touch" starts a text or email for the visitor, worded for what they choose.
// Nothing is sent through the site: the links open the visitor's own messages or email app.
document.querySelectorAll("[data-contact]").forEach((box) => {
  const first = box.dataset.first;
  const sms = box.querySelector("[data-sms]");
  const mail = box.querySelector("[data-mail]");
  const nameInput = box.querySelector("#cb-name");
  const update = () => {
    const name = (nameInput.value || "").replace(/[^\p{L}\p{M}' -]/gu, "").trim().slice(0, 40);
    const picked = box.querySelector('input[name="cb-topic"]:checked');
    const topic = picked ? picked.value : "my finances";
    const label = picked ? picked.dataset.label : "";
    const hi = `Hi ${first}, ` + (name ? `it's ${name}. ` : "");
    const text = `${hi}I found you on the GC Wealth website and I'd like to talk about ${topic}. When's a good time for a quick chat?`;
    const subject = "Enquiry from the GC Wealth website" + (label ? `: ${label}` : "");
    const body = `Hi ${first},\n\nI found you on the GC Wealth website and I'd like to talk about ${topic}.\n\n` +
      `A bit about what I'm after:\n\n\nThe best way and time to reach me:\n\n\nThanks,\n${name}`;
    if (sms) sms.href = `${sms.href.split("?")[0]}?&body=${encodeURIComponent(text)}`;
    if (mail) mail.href = `${mail.href.split("?")[0]}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  };
  box.addEventListener("input", update);
  box.addEventListener("change", update);
});

// First home buyers: show one state's grant and duty help at a time. Without this, every state shows.
document.querySelectorAll("[data-fhb]").forEach((box) => {
  box.classList.add("is-picking");
  const show = () => {
    const code = (box.querySelector('input[name="fhb-state"]:checked') || {}).value;
    box.querySelectorAll(".fhb-state").forEach((s) => { s.hidden = s.dataset.state !== code; });
  };
  box.addEventListener("change", show);
  show();
});
