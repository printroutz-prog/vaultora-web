"use strict";

const $ = (id) => document.getElementById(id);
const form = $("unlock-form");
const search = $("search");
const scope = $("scope");
const details = $("details");
const idleMs = 300000;
let database, savedRecord, session, worker, idle, noticeTimer, codeTimer;
let selected = null;
let generation = 0;

function storage() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("vaultora-web-private-copy-v1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("vault");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error("Close any other Vaultora tabs and reload."));
  });
}
function store(mode, operate) {
  return new Promise((resolve, reject) => {
    const tx = database.transaction("vault", mode);
    const request = operate(tx.objectStore("vault"));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || new Error("Local storage failed."));
    tx.onerror = () => reject(tx.error);
  });
}
function element(tag, text, css) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (css) node.className = css;
  return node;
}
function button(label, click, css = "quiet") {
  const node = element("button", label, css);
  node.type = "button";
  node.onclick = click;
  return node;
}
function announce(text) {
  clearTimeout(noticeTimer);
  $("message").textContent = text;
  $("message").hidden = false;
  noticeTimer = setTimeout(() => {
    $("message").hidden = true;
  }, 2700);
}
function authPanel(message = "") {
  const needsSetup = !savedRecord;
  $("auth-heading").textContent = needsSetup
    ? "Set up your web vault"
    : "Unlock your vault";
  $("auth-description").textContent = needsSetup
    ? "Choose an encrypted .vaultora backup and use its master passphrase. Create a separate web PIN for this browser."
    : "Enter your master passphrase and web PIN. This copy is saved on this device.";
  $("file-field").hidden = $("repeat-field").hidden = !needsSetup;
  for (const id of ["backup", "repeat"])
    $(id).required = $(id).disabled = false;
  $("backup").required = $("repeat").required = needsSetup;
  $("backup").disabled = $("repeat").disabled = !needsSetup;
  $("reset").hidden = needsSetup;
  $("unlock").textContent = needsSetup
    ? "Create encrypted web copy"
    : "Unlock vault";
  $("unlock").disabled = false;
  $("auth-status").textContent = message;
  form.reset();
  form.hidden = false;
}
function clearCode() {
  clearTimeout(codeTimer);
}
function lock(message = "") {
  generation++;
  worker?.terminate();
  worker = undefined;
  clearTimeout(idle);
  clearTimeout(noticeTimer);
  clearCode();
  session = undefined;
  selected = null;
  details.replaceChildren();
  $("entries").replaceChildren();
  scope.replaceChildren();
  search.value = "";
  $("count").textContent = "";
  $("message").textContent = "";
  $("message").hidden = true;
  $("workspace").hidden = $("lock").hidden = true;
  $("access").hidden = false;
  authPanel(message);
}
function touch() {
  if (!session) return;
  clearTimeout(idle);
  idle = setTimeout(
    () => lock("Vault locked after five minutes without activity."),
    idleMs,
  );
}
function showVault(state) {
  if (!state.vaults.length || !Array.isArray(state.items))
    throw new Error("Invalid vault data.");
  session = state;
  scope.replaceChildren(
    new Option("All vaults", ""),
    ...state.vaults.map((v) => new Option(v.name, v.id)),
  );
  $("access").hidden = true;
  $("workspace").hidden = $("lock").hidden = false;
  renderList();
  document.querySelector(".library-title h1").setAttribute("tabindex", "-1");
  document.querySelector(".library-title h1").focus();
  touch();
}
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (worker || $("unlock").disabled) return;
  const passphrase = $("pass").value,
    pin = $("pin").value;
  const setup = !savedRecord;
  if (setup && pin !== $("repeat").value) {
    $("auth-status").textContent = "Your web PINs do not match.";
    return;
  }
  const file = setup ? $("backup").files[0] : null;
  if (setup && (!file || file.size > 16 * 1024 * 1024)) {
    $("auth-status").textContent =
      "Choose an encrypted Vaultora backup up to 16 MB.";
    return;
  }
  const attempt = ++generation;
  $("unlock").disabled = $("reset").disabled = true;
  $("auth-status").textContent = "Opening your vault on this device…";
  $("pass").value = $("pin").value = $("repeat").value = "";
  try {
    const buffer = file ? await file.arrayBuffer() : null;
    if (generation !== attempt) return;
    const activeWorker = new Worker("crypto-worker.js");
    worker = activeWorker;
    activeWorker.onmessage = async ({ data }) => {
      activeWorker.terminate();
      if (attempt !== generation) return;
      if (!data.ok) {
        worker = undefined;
        authPanel(data.message);
        $("reset").disabled = false;
        return;
      }
      try {
        if (data.record) {
          await store("readwrite", (table) =>
            table.put(data.record, "encrypted"),
          );
          savedRecord = data.record;
        }
        if (attempt === generation && !document.hidden) {
          form.reset();
          showVault(data.state);
        } else if (document.hidden)
          lock("Vault locked when you left the page.");
        else authPanel();
      } catch {
        if (attempt === generation)
          authPanel(
            "This browser could not save the encrypted copy. Check available storage.",
          );
      } finally {
        if (worker === activeWorker) worker = undefined;
        $("reset").disabled = false;
      }
    };
    activeWorker.onerror = () => {
      if (attempt === generation) {
        lock("Could not open the vault on this device.");
        $("reset").disabled = false;
      }
    };
    activeWorker.postMessage(
      { record: savedRecord, buffer, passphrase, pin },
      buffer ? [buffer] : [],
    );
  } catch {
    if (attempt === generation) {
      lock("Could not open the backup in this browser.");
      $("reset").disabled = false;
    }
  }
});
$("reset").addEventListener("click", async () => {
  if (
    !confirm(
      "Remove the encrypted copy saved in this browser? You’ll need your original backup to set it up again.",
    )
  )
    return;
  try {
    await store("readwrite", (table) => table.delete("encrypted"));
    savedRecord = undefined;
    lock("Web copy removed from this browser.");
  } catch {
    $("auth-status").textContent =
      "The browser could not remove the saved copy.";
  }
});
$("lock").addEventListener("click", () => lock());
document.addEventListener("visibilitychange", () => {
  if (document.hidden && (session || worker || $("unlock").disabled)) {
    lock("Vault locked when you left the page.");
    $("reset").disabled = false;
  }
});
window.addEventListener("pagehide", () => {
  if (session || worker || $("unlock").disabled) {
    lock();
    $("reset").disabled = false;
  }
});
for (const type of ["pointerdown", "keydown", "input"])
  document.addEventListener(type, touch, { passive: true });

search.addEventListener("input", renderList);
scope.addEventListener("change", renderList);
function renderList() {
  clearCode();
  const list = $("entries");
  const query = search.value.trim().toLowerCase();
  const names = new Map(session.vaults.map((v) => [v.id, v.name]));
  const rows = session.items.filter(
    (i) =>
      (!scope.value || i.vaultId === scope.value) &&
      [i.title, i.username, i.website, ...i.tags].some((value) =>
        value.toLowerCase().includes(query),
      ),
  );
  if (!rows.includes(selected)) selected = rows[0] || null;
  $("count").textContent =
    rows.length + (rows.length === 1 ? " entry" : " entries");
  const fragment = document.createDocumentFragment();
  for (const entry of rows) {
    const item = element("li");
    const control = button(
      entry.title,
      () => {
        selected = entry;
        for (const row of list.querySelectorAll("button"))
          row.removeAttribute("aria-current");
        control.setAttribute("aria-current", "true");
        renderEntry(entry, names.get(entry.vaultId));
        if (window.matchMedia("(max-width: 730px)").matches) details.focus();
      },
      "entry",
    );
    if (entry === selected) control.setAttribute("aria-current", "true");
    control.append(
      element("small", names.get(entry.vaultId) + " · " + entry.kind),
    );
    item.append(control);
    fragment.append(item);
  }
  list.replaceChildren(fragment);
  renderEntry(selected, selected && names.get(selected.vaultId));
}
function copy(value) {
  if (!navigator.clipboard) {
    announce("Clipboard unavailable. Reveal and select the value to copy it.");
    return;
  }
  navigator.clipboard.writeText(value).then(
    () => announce("Copied"),
    () =>
      announce(
        "Clipboard unavailable. Reveal and select the value to copy it.",
      ),
  );
}
function valueRow(label, value, secret = false) {
  const row = element("div", null, "row");
  const text = element("div");
  const content = element("p", secret ? "••••••••••••" : value);
  text.append(element("small", label), content);
  const actions = element("div", null, "row-actions");
  if (secret) {
    let visible = false;
    const reveal = button("Show", () => {
      visible = !visible;
      reveal.textContent = visible ? "Hide" : "Show";
      content.textContent = visible ? value : "••••••••••••";
    });
    reveal.setAttribute("aria-label", "Show or hide " + label);
    actions.append(reveal);
  }
  if (value) {
    const copyButton = button("Copy", () => copy(value));
    copyButton.setAttribute("aria-label", "Copy " + label);
    actions.append(copyButton);
  }
  row.append(text, actions);
  return row;
}
async function token(config) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const raw = new Uint8Array(Math.floor((config.secret.length * 5) / 8));
  let bits = 0,
    value = 0,
    offset = 0;
  for (const char of config.secret) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      raw[offset++] = value >> bits;
      value &= (1 << bits) - 1;
    }
  }
  let key;
  try {
    key = await crypto.subtle.importKey(
      "raw",
      raw,
      { name: "HMAC", hash: "SHA-" + config.algorithm.slice(3) },
      false,
      ["sign"],
    );
  } finally {
    raw.fill(0);
  }
  const period = config.period * 1000;
  const step = Math.floor(Date.now() / period);
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(step));
  const mac = new DataView(await crypto.subtle.sign("HMAC", key, counter));
  const at = mac.getUint8(mac.byteLength - 1) & 15;
  const number = (mac.getUint32(at) & 0x7fffffff) % 10 ** config.digits;
  return {
    code: String(number).padStart(config.digits, "0"),
    expires: (step + 1) * period,
  };
}
function otpRow(config) {
  const row = element("div", null, "row");
  const section = element("div");
  const value = element("p", "••••••");
  const expiry = element("small");
  const actions = element("div", null, "row-actions");
  let current,
    visible = false,
    sequence = 0;
  const copyCode = button("Copy code", () => {
    if (current && current.expires > Date.now()) copy(current.code);
  });
  copyCode.hidden = true;
  async function update(expected) {
    if (!visible || !row.isConnected || expected !== sequence) return;
    if (!current || current.expires <= Date.now()) {
      try {
        const next = await token(config);
        if (!visible || !row.isConnected || expected !== sequence) return;
        current = next;
      } catch {
        announce("This browser could not generate the code.");
        return;
      }
    }
    value.textContent = current.code;
    expiry.textContent =
      "Refreshes in " +
      Math.max(0, Math.ceil((current.expires - Date.now()) / 1000)) +
      "s";
    copyCode.hidden = false;
    codeTimer = setTimeout(
      () => update(expected),
      Math.min(1000, Math.max(20, current.expires - Date.now())),
    );
  }
  const display = button("Show code", () => {
    visible = !visible;
    const expected = ++sequence;
    display.textContent = visible ? "Hide code" : "Show code";
    if (visible) update(expected);
    else {
      clearCode();
      current = null;
      value.textContent = "••••••";
      expiry.textContent = "";
      copyCode.hidden = true;
    }
  });
  section.append(element("small", "One-time code"), value, expiry);
  actions.append(display, copyCode);
  row.append(section, actions);
  return row;
}
function renderEntry(entry, vault) {
  clearCode();
  details.replaceChildren();
  if (!entry) {
    details.append(element("h2", "No matching entries"));
    return;
  }
  details.append(
    element("h2", entry.title),
    element(
      "p",
      vault + " · " + entry.kind + (entry.favorite ? " · Favorite" : ""),
    ),
  );
  const rows = [];
  for (const [label, value, secret] of [
    ["Username", entry.username, false],
    ["Password", entry.password, true],
    ["Website", entry.website, false],
    [entry.kind, entry.secret, true],
    ["Notes", entry.notes, false],
    ["Tags", entry.tags.join(", "), false],
  ])
    if (value) rows.push(valueRow(label, value, secret));
  if (entry.game)
    for (const [label, value] of [
      ["Platform", entry.game.platform],
      ["Status", entry.game.status],
      ["Account health", entry.game.health],
      ["Password status", entry.game.pwStatus],
      ["Skins", entry.game.skins.toLocaleString()],
      ["V-Bucks", entry.game.vbucks.toLocaleString()],
      ["Rare skins", entry.game.rare],
    ])
      if (value) rows.push(valueRow(label, value));
  for (const field of entry.custom)
    rows.push(valueRow(field.name, field.value, field.hidden));
  if (entry.authenticator)
    rows.splice(Math.min(rows.length, 2), 0, otpRow(entry.authenticator));
  details.append(...rows);
}
(async () => {
  try {
    if (!isSecureContext || !crypto.subtle)
      throw new Error("A secure browser connection is required.");
    database = await storage();
    savedRecord = await store("readonly", (table) => table.get("encrypted"));
    authPanel();
  } catch {
    $("auth-heading").textContent = "Web vault unavailable";
    $("auth-description").textContent =
      "Open the HTTPS link in Safari with website storage enabled.";
  }
})();
