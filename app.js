/* MaxV Gift — мини-приложение.
 * Показывает только реальные данные из Supabase: баланс, кейсы, игры,
 * инвентарь, историю операций и онлайн. Никакой демо-статистики нет.
 */
const SUPABASE_URL = "https://qcubqqwrjyacdxevxrqn.supabase.co";
const SUPABASE_KEY = "sb_publishable_IU2gnbQOPS8UOLRrk1Ffrg_himPoSQd";

// Имя бота без @ — для счёта на звёзды и реферальных ссылок
const BOT_USERNAME = "MaxV_GiftBot";
const SUPPORT_USERNAME = "@MaxVashchenko";
const STARS_PACKS = [50, 100, 250, 500, 1000];

// Карточка владельца. Впишите ссылку на настоящее фото в photo —
// пока её нет, показывается монограмма, а не чужое лицо.
const OWNER = {
  name: "Макс Ващенко",
  role: "Основатель MaxV Gift",
  note: "Отвечает за развитие проекта и выплаты",
  photo: "",
};

const ERRORS = {
  BALANCE_TOO_LOW: "Недостаточно звёзд на балансе",
  BET_TOO_LOW: "Ставка слишком маленькая",
  AMOUNT_TOO_LOW: "Сумма слишком маленькая",
  USER_NOT_FOUND: "Профиль не найден, откройте приложение заново",
  CASE_NOT_FOUND: "Кейс не найден",
  FREE_CASE_COOLDOWN: "Бесплатный кейс доступен раз в 24 часа",
  CELL_ALREADY_OPEN: "Эта клетка уже открыта",
  CELL_INVALID: "Неверная клетка",
  ROUND_FINISHED: "Раунд уже завершён",
  ROUND_NOT_FOUND: "Раунд не найден",
  KIND_INVALID: "Неверный тип заявки",
};

const TX_LABELS = {
  deposit_stars: "Пополнение звёздами",
  deposit_nft: "Пополнение NFT",
  withdraw_stars: "Вывод звёзд",
  withdraw_nft: "Вывод NFT",
  auto_gift_drop: "Автовывод подарка",
  admin_credit: "Начисление администратором",
};

const TX_STATUS = { pending: "в обработке", completed: "готово", rejected: "отклонено" };

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const tg = window.Telegram ? window.Telegram.WebApp : null;

const state = {
  me: null,
  balance: 0,
  profile: null,
  cases: [],
  stats: null,
  tab: "cases",
  mines: null,
  rocket: null,
};

const view = document.getElementById("view");
const toastEl = document.getElementById("toast");
const sheet = document.getElementById("sheet");
const sheetCard = document.getElementById("sheetCard");

/* ---------------- утилиты ---------------- */
const money = (value) => new Intl.NumberFormat("ru-RU").format(Math.round(Number(value) || 0));

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function haptic(style) {
  try {
    tg.HapticFeedback.impactOccurred(style || "light");
  } catch (error) {
    /* открыто не в Telegram */
  }
}

let toastTimer = null;
function toast(text) {
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 2600);
}

async function rpc(name, args) {
  const { data, error } = await sb.rpc(name, args);
  if (error) {
    const raw = String(error.message || "");
    const key = Object.keys(ERRORS).find((code) => raw.indexOf(code) >= 0);
    throw new Error(key ? ERRORS[key] : raw);
  }
  return data;
}

function openBot(payload) {
  const url = "https://t.me/" + BOT_USERNAME + "?start=" + encodeURIComponent(payload);
  if (tg && tg.openTelegramLink) tg.openTelegramLink(url);
  else window.open(url, "_blank");
}

function initials(name) {
  return String(name || "?")
    .trim()
    .split(/\s+/)
    .map((part) => part.charAt(0))
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

function setBalance(value) {
  const next = Number(value) || 0;
  const grew = next > state.balance;
  state.balance = next;
  document.getElementById("balanceValue").textContent = money(next);
  if (grew) {
    const chip = document.getElementById("balanceChip");
    chip.classList.add("bump");
    setTimeout(() => chip.classList.remove("bump"), 240);
  }
}

function setOnline(stats) {
  const label = document.getElementById("onlineLabel");
  if (!stats) {
    label.textContent = "нет связи с базой";
    return;
  }
  label.innerHTML = '<span class="dot"></span>' + money(stats.online) + " онлайн";
}

/* Создаёт или обновляет профиль игрока в базе (бот делает то же на /start). */
async function ensureUser(tgUser) {
  const startParam = (tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param) || "";
  const digits = String(startParam).replace(/^ref/, "").replace(/\D/g, "");
  const ref = digits ? Number(digits) : null;
  try {
    await rpc("app_bootstrap_user", {
      p_user_id: tgUser.id,
      p_username: tgUser.username || "",
      p_first_name: [tgUser.first_name, tgUser.last_name].filter(Boolean).join(" ") || "Игрок",
      p_ref: ref && ref !== tgUser.id ? ref : null,
    });
  } catch (error) {
    /* профиль создастся при следующем открытии или ботом */
    console.error("bootstrap", error);
  }
}

/* ---------------- запуск ---------------- */
async function boot() {
  if (tg) {
    tg.ready();
    tg.expand();
    try {
      tg.setHeaderColor("#0A0716");
      tg.setBackgroundColor("#0A0716");
    } catch (error) {
      /* старые клиенты Telegram */
    }
  }

  const tgUser = tg && tg.initDataUnsafe ? tg.initDataUnsafe.user : null;
  if (tgUser) {
    state.me = {
      id: tgUser.id,
      name: [tgUser.first_name, tgUser.last_name].filter(Boolean).join(" ") || tgUser.username || "Игрок",
      username: tgUser.username || "",
      photo: tgUser.photo_url || "",
    };
    /* строку users обычно создаёт бот на /start; если бот был недоступен,
       мини-приложение заводит её само — иначе профиль не открывается */
    await ensureUser(tgUser);
  }

  document.getElementById("tabbar").addEventListener("click", (event) => {
    const button = event.target.closest("[data-tab]");
    if (button) switchTab(button.dataset.tab);
  });

  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) closeSheet();
  });

  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "visible") return;
    await refreshProfile(true);
    await loadStats();
  });

  await Promise.all([loadCases(), loadStats()]);
  await refreshProfile(false);
  switchTab("cases");

  // оплата проходит в боте, поэтому баланс подтягиваем сам
  setInterval(() => {
    if (document.visibilityState === "visible" && state.me) refreshProfile(true);
  }, 12000);

  setInterval(() => {
    if (document.visibilityState === "visible") loadStats();
  }, 45000);
}

async function loadCases() {
  const { data, error } = await sb.from("cases").select("*").order("price", { ascending: true });
  state.cases = error ? [] : data || [];
}

async function loadStats() {
  try {
    state.stats = await rpc("app_stats", {});
  } catch (error) {
    state.stats = null;
  }
  setOnline(state.stats);
}

async function refreshProfile(silent) {
  if (!state.me) return;
  try {
    try {
      await rpc("app_heartbeat", { p_user_id: state.me.id });
    } catch (error) {
      /* профиль ещё не создан — user_dashboard ниже подскажет */
    }
    const data = await rpc("user_dashboard", { p_user_id: state.me.id });
    state.profile = data;
    setBalance(data.user.balance);
    if (!silent && state.tab === "profile") renderProfile();
    if (!silent && state.tab === "wallet") renderWallet();
  } catch (error) {
    if (!silent) toast(error.message);
  }
}

/* ---------------- вкладки ---------------- */
function switchTab(tab) {
  state.tab = tab;
  document.querySelectorAll(".tab").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.tab === tab);
  });
  view.style.animation = "none";
  void view.offsetWidth;
  view.style.animation = "";
  if (tab === "cases") renderCases();
  if (tab === "games") renderGames();
  if (tab === "inventory") renderInventory();
  if (tab === "wallet") renderWallet();
  if (tab === "profile") renderProfile();
  window.scrollTo(0, 0);
}

function statsBlock() {
  const stats = state.stats;
  const value = (key) => (stats ? money(stats[key]) : "—");
  return (
    '<div class="stats">' +
    '<div class="stat"><b>' + value("players") + "</b><span>игроков в базе</span></div>" +
    '<div class="stat"><b>' + value("online") + "</b><span>сейчас онлайн</span></div>" +
    '<div class="stat"><b>' + value("rounds") + "</b><span>сыграно раундов</span></div>" +
    '<div class="stat"><b>' + value("paid_out") + " ⭐</b><span>выплачено</span></div>" +
    "</div>"
  );
}

function noTelegramNotice() {
  if (state.me) return "";
  return (
    '<div class="notice">Откройте приложение через Telegram-бота @' +
    BOT_USERNAME +
    ", чтобы играть со своего профиля.</div>"
  );
}

/* ---------------- кейсы ---------------- */
function caseArt(item) {
  const top = (item.items || [])
    .slice()
    .sort((a, b) => (b.price || 0) - (a.price || 0))
    .slice(0, 3);
  const list = top.length ? top : [{ emoji: "🎁" }];
  return (
    '<div class="case-art">' +
    list.map((prize) => '<span class="case-emoji">' + (prize.emoji || "🎁") + "</span>").join("") +
    "</div>"
  );
}

function renderCases() {
  const cards = state.cases
    .map((item) => {
      const prizes = (item.items || [])
        .slice()
        .sort((a, b) => (b.price || 0) - (a.price || 0))
        .slice(0, 3)
        .map((prize) => '<span class="chip">' + (prize.emoji || "🎁") + " " + money(prize.price) + "</span>")
        .join("");
      const price = item.is_free ? "Бесплатно" : money(item.price) + " ⭐";
      return (
        '<div class="case-card">' +
        caseArt(item) +
        '<div class="case-head"><div><div class="case-name">' + escapeHtml(item.name) + "</div>" +
        '<div class="brand-sub">' + (item.items || []).length + " предметов</div></div>" +
        '<div class="case-price">' + price + "</div></div>" +
        '<div class="case-items">' + prizes + "</div>" +
        '<button class="btn" data-case="' + item.id + '">Открыть</button>' +
        "</div>"
      );
    })
    .join("");

  view.innerHTML =
    '<div class="section-title"><h2>MaxV Gift</h2><span>живая статистика</span></div>' +
    statsBlock() +
    noTelegramNotice() +
    '<div class="section-title"><h2>Кейсы</h2><span>' + state.cases.length + " шт.</span></div>" +
    (cards || '<div class="empty">Кейсы ещё не добавлены в базу</div>');

  view.querySelectorAll("[data-case]").forEach((button) => {
    button.addEventListener("click", () => openCase(button.dataset.case));
  });
}

async function openCase(caseId) {
  if (!state.me) {
    toast("Откройте приложение через Telegram");
    return;
  }
  const item = state.cases.find((row) => row.id === caseId);
  if (!item) return;

  openSheet(
    '<div class="section-title"><h2>' + escapeHtml(item.name) + "</h2><span>розыгрыш</span></div>" +
      '<div class="reel"><div class="reel-track" id="reelTrack"></div></div>' +
      '<p class="brand-sub">Сервер перемешивает содержимое…</p>'
  );

  const track = document.getElementById("reelTrack");
  const pool = (item.items || []).length ? item.items : [{ emoji: "🎁" }];
  let strip = "";
  for (let index = 0; index < 26; index += 1) {
    const pick = pool[Math.floor(Math.random() * pool.length)];
    strip += '<div class="reel-item">' + (pick.emoji || "🎁") + "</div>";
  }
  track.innerHTML = strip;

  try {
    const result = await rpc("open_case", { p_user_id: state.me.id, p_case_id: item.id });
    setBalance(result.balance);
    track.style.transition = "transform 2.6s cubic-bezier(0.12, 0.75, 0.06, 1)";
    track.style.transform = "translateX(-" + 21 * 72 + "px)";
    setTimeout(() => showCaseResult(result.item), 2650);
  } catch (error) {
    closeSheet();
    toast(error.message);
  }
}

function showCaseResult(prize) {
  if (!prize) {
    openSheet(
      '<div class="section-title"><h2>Пусто</h2><span>без выигрыша</span></div>' +
        '<p class="brand-sub">В этот раз предмет не выпал.</p>' +
        '<button class="btn" onclick="closeSheet()">Понятно</button>'
    );
    return;
  }
  openSheet(
    '<div class="section-title"><h2>Выигрыш</h2><span>' + escapeHtml(prize.type || "подарок") + "</span></div>" +
      '<div style="text-align:center;padding:10px 0 4px;font-size:64px">' + (prize.emoji || "🎁") + "</div>" +
      '<div style="text-align:center"><b style="font-size:17px">' + escapeHtml(prize.name || "") + "</b>" +
      '<div class="case-price" style="margin-top:6px">' + money(prize.price) + " ⭐</div></div>" +
      '<p class="brand-sub" style="text-align:center;margin:12px 0 16px">' +
      (prize.autoWithdraw && prize.price <= 10 ? "Подарок ушёл на автовывод" : "Предмет добавлен в инвентарь") +
      "</p>" +
      '<button class="btn" onclick="closeSheet()">Забрать</button>'
  );
  haptic("medium");
}

/* ---------------- игры ---------------- */
function quickBets(id) {
  return (
    '<div class="quick-bets" data-quick="' + id + '">' +
    [10, 50, 100, 500]
      .map((value) => '<button data-add="' + value + '">+' + value + "</button>")
      .join("") +
    "</div>"
  );
}

function bindQuick(root) {
  root.querySelectorAll("[data-quick]").forEach((row) => {
    const input = document.getElementById(row.dataset.quick);
    row.addEventListener("click", (event) => {
      const button = event.target.closest("[data-add]");
      if (!button || !input) return;
      input.value = String((Number(input.value) || 0) + Number(button.dataset.add));
    });
  });
}

function renderGames() {
  view.innerHTML =
    noTelegramNotice() +
    '<div class="section-title"><h2>Игры</h2><span>результат считает сервер</span></div>' +
    '<div class="card" style="margin-bottom:12px">' +
    '<div class="case-name">Мины</div>' +
    '<div class="brand-sub" style="margin:4px 0 12px">Открывайте клетки и забирайте до взрыва</div>' +
    '<div id="minesArea"></div></div>' +
    '<div class="card" style="margin-bottom:12px">' +
    '<div class="case-name">Ракетка</div>' +
    '<div class="brand-sub" style="margin:4px 0 12px">Множитель растёт, успейте забрать</div>' +
    '<div class="rocket-stage"><div class="rocket-mult" id="rocketMult">×1.00</div></div>' +
    '<div id="rocketArea"></div></div>' +
    '<div class="card">' +
    '<div class="case-name">Апгрейд</div>' +
    '<div class="brand-sub" style="margin:4px 0 12px">Шанс поймать NFT Liberty Figure</div>' +
    '<div id="upgradeArea"></div></div>';

  minesSetup();
  rocketSetup();
  upgradeSetup();
}

/* --- мины --- */
function minesSetup() {
  const area = document.getElementById("minesArea");
  if (!area) return;
  area.innerHTML =
    '<div class="field"><label>Ставка, ⭐</label>' +
    '<input id="minesBet" type="number" min="10" step="10" value="50" inputmode="numeric" /></div>' +
    quickBets("minesBet") +
    '<div class="field"><label>Мин на поле</label>' +
    '<select id="minesBombs"><option value="3">3</option><option value="5" selected>5</option>' +
    '<option value="10">10</option></select></div>' +
    '<button class="btn" id="minesStart">Начать раунд</button>';
  bindQuick(area);
  document.getElementById("minesStart").addEventListener("click", startMines);
}

async function startMines() {
  if (!state.me) return toast("Откройте приложение через Telegram");
  const bet = Number(document.getElementById("minesBet").value) || 0;
  const bombs = Number(document.getElementById("minesBombs").value) || 5;
  if (bet < 10) return toast("Минимальная ставка 10 ⭐");
  const button = document.getElementById("minesStart");
  button.disabled = true;
  try {
    const data = await rpc("mines_start", { p_user_id: state.me.id, p_bet: bet, p_bombs: bombs });
    setBalance(data.balance);
    state.mines = { roundId: data.round_id, bet, openedCells: [], multiplier: 1, active: true };
    minesActiveView();
    haptic("light");
  } catch (error) {
    toast(error.message);
    button.disabled = false;
  }
}

function minesActiveView() {
  const area = document.getElementById("minesArea");
  let cells = "";
  for (let index = 0; index < 25; index += 1) {
    cells += '<button class="mine" data-cell="' + index + '"></button>';
  }
  area.innerHTML =
    '<div class="mines-grid" id="minesGrid">' + cells + "</div>" +
    '<div class="case-head"><div class="brand-sub">Множитель</div>' +
    '<div class="case-price" id="minesMult">×1.00</div></div>' +
    '<button class="btn btn-violet" id="minesCashout" style="margin-top:10px">Забрать</button>';
  document.getElementById("minesGrid").addEventListener("click", onMineClick);
  document.getElementById("minesCashout").addEventListener("click", cashoutMines);
}

async function onMineClick(event) {
  const cell = event.target.closest("[data-cell]");
  if (!cell || !state.mines || !state.mines.active) return;
  const index = Number(cell.dataset.cell);
  if (state.mines.openedCells.indexOf(index) >= 0) return;
  cell.disabled = true;
  try {
    const result = await rpc("mines_reveal", {
      p_user_id: state.me.id,
      p_round_id: state.mines.roundId,
      p_cell: index,
    });
    if (result.hit) {
      state.mines.active = false;
      const grid = document.getElementById("minesGrid");
      const cashout = document.getElementById("minesCashout");
      if (cashout) cashout.disabled = true;
      for (let column = 0; cell && column < 25; column += 1) {
        if (result.layout.charAt(column) === "1") {
          const node = grid.querySelector('[data-cell="' + column + '"]');
          if (node) {
            node.className = "mine bomb";
            node.textContent = "💣";
          }
        }
      }
      toast("Мины. Ставка сгорела");
      haptic("heavy");
      setTimeout(() => {
        state.mines = null;
        minesSetup();
      }, 2200);
      return;
    }
    state.mines.openedCells.push(index);
    state.mines.multiplier = Number(result.multiplier);
    cell.className = "mine opened";
    cell.textContent = "💎";
    const label = document.getElementById("minesMult");
    if (label) label.textContent = "×" + Number(result.multiplier).toFixed(2);
    haptic("light");
  } catch (error) {
    toast(error.message);
  }
}

async function cashoutMines() {
  if (!state.mines || !state.mines.active) return;
  if (!state.mines.openedCells.length) return toast("Откройте хотя бы одну клетку");
  try {
    const result = await rpc("mines_cashout", {
      p_user_id: state.me.id,
      p_round_id: state.mines.roundId,
    });
    setBalance(result.balance);
    state.mines = null;
    toast("Забрано " + money(result.payout) + " ⭐ (×" + Number(result.multiplier).toFixed(2) + ")");
    haptic("medium");
    minesSetup();
  } catch (error) {
    toast(error.message);
  }
}

/* --- ракета --- */
function rocketSetup() {
  const area = document.getElementById("rocketArea");
  if (!area) return;
  area.innerHTML =
    '<div class="field"><label>Ставка, ⭐</label>' +
    '<input id="rocketBet" type="number" min="10" step="10" value="50" inputmode="numeric" /></div>' +
    quickBets("rocketBet") +
    '<button class="btn" id="rocketStart">Запустить</button>';
  bindQuick(area);
  document.getElementById("rocketStart").addEventListener("click", startRocket);
}

async function startRocket() {
  if (!state.me) return toast("Откройте приложение через Telegram");
  const bet = Number(document.getElementById("rocketBet").value) || 0;
  if (bet < 10) return toast("Минимальная ставка 10 ⭐");
  const button = document.getElementById("rocketStart");
  button.disabled = true;
  try {
    const data = await rpc("rocket_start", { p_user_id: state.me.id, p_bet: bet });
    setBalance(data.balance);
    state.rocket = { roundId: data.round_id, bet, multiplier: 1, timer: null };
    const area = document.getElementById("rocketArea");
    area.innerHTML = '<button class="btn btn-violet" id="rocketCashout">Забрать</button>';
    document.getElementById("rocketCashout").addEventListener("click", cashoutRocket);
    runRocketTicker();
    haptic("light");
  } catch (error) {
    toast(error.message);
    button.disabled = false;
  }
}

function runRocketTicker() {
  const startedAt = performance.now();
  const loop = () => {
    if (!state.rocket) return;
    const seconds = (performance.now() - startedAt) / 1000;
    const value = Math.min(1 + seconds * 0.55, 50);
    state.rocket.multiplier = Math.round(value * 100) / 100;
    const mult = document.getElementById("rocketMult");
    const button = document.getElementById("rocketCashout");
    if (mult) mult.textContent = "×" + state.rocket.multiplier.toFixed(2);
    if (button) {
      button.textContent = "Забрать " + money(state.rocket.bet * state.rocket.multiplier) + " ⭐";
    }
    state.rocket.timer = requestAnimationFrame(loop);
  };
  loop();
}

async function cashoutRocket() {
  if (!state.rocket) return;
  cancelAnimationFrame(state.rocket.timer);
  const round = state.rocket;
  state.rocket = null;
  const mult = document.getElementById("rocketMult");
  try {
    const result = await rpc("rocket_cashout", {
      p_user_id: state.me.id,
      p_round_id: round.roundId,
      p_multiplier: round.multiplier,
    });
    setBalance(result.balance);
    if (result.won) {
      toast("Забрано " + money(result.payout) + " ⭐");
      haptic("medium");
    } else {
      if (mult) {
        mult.textContent = "×" + result.crash_point;
        mult.classList.add("crashed");
      }
      toast("Краш на ×" + result.crash_point);
      haptic("heavy");
    }
  } catch (error) {
    toast(error.message);
  }
  setTimeout(() => {
    if (mult) {
      mult.textContent = "×1.00";
      mult.classList.remove("crashed");
    }
    rocketSetup();
  }, 2000);
}

/* --- апгрейд --- */
function upgradeSetup() {
  const area = document.getElementById("upgradeArea");
  if (!area) return;
  area.innerHTML =
    '<div class="field"><label>Ставка, ⭐</label>' +
    '<input id="upgradeBet" type="number" min="20" step="10" value="50" inputmode="numeric" /></div>' +
    quickBets("upgradeBet") +
    '<button class="btn" id="upgradeSpin">Крутить</button>';
  bindQuick(area);
  document.getElementById("upgradeSpin").addEventListener("click", spinUpgrade);
}

async function spinUpgrade() {
  if (!state.me) return toast("Откройте приложение через Telegram");
  const bet = Number(document.getElementById("upgradeBet").value) || 0;
  if (bet < 20) return toast("Минимальная ставка 20 ⭐");
  const button = document.getElementById("upgradeSpin");
  button.disabled = true;
  button.textContent = "Крутим…";
  try {
    const result = await rpc("upgrade_spin", { p_user_id: state.me.id, p_bet: bet });
    setBalance(result.balance);
    if (result.won && result.item) {
      toast("NFT выпал: " + result.item.name);
      haptic("heavy");
    } else {
      toast("Апгрейд не удался");
    }
  } catch (error) {
    toast(error.message);
  }
  button.disabled = false;
  button.textContent = "Крутить";
}

/* ---------------- инвентарь ---------------- */
/* ---------------- инвентарь ---------------- */
async function renderInventory() {
  if (!state.me) {
    view.innerHTML = noTelegramNotice();
    return;
  }
  view.innerHTML = '<div class="empty">Загружаем инвентарь…</div>';
  const { data, error } = await sb
    .from("inventory")
    .select("*")
    .eq("user_id", state.me.id)
    .eq("status", "in_stock")
    .order("created_at", { ascending: false });

  if (error) {
    view.innerHTML = '<div class="empty">Не удалось загрузить инвентарь: ' + escapeHtml(error.message) + "</div>";
    return;
  }
  if (!data.length) {
    view.innerHTML =
      '<div class="section-title"><h2>Инвентарь</h2><span>0 предметов</span></div>' +
      '<div class="empty">Пока пусто. Откройте кейс, чтобы получить первый подарок.</div>';
    return;
  }

  const rows = data
    .map(
      (item) =>
        '<div class="row"><div class="row-main"><b>' +
        escapeHtml((item.item_emoji || "🎁") + " " + (item.item_name || "")) +
        "</b><span>" + money(item.price) + " ⭐ · " + escapeHtml(item.item_type || "подарок") + "</span></div>" +
        '<button class="row-action" data-withdraw="' + item.id + '">Вывести</button></div>'
    )
    .join("");

  view.innerHTML =
    '<div class="section-title"><h2>Инвентарь</h2><span>' + data.length + " шт.</span></div>" +
    '<div class="card">' + rows + "</div>";

  view.querySelectorAll("[data-withdraw]").forEach((button) => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await rpc("withdraw_inventory", {
          p_user_id: state.me.id,
          p_item_id: button.dataset.withdraw,
        });
        toast("Заявка на вывод создана");
        haptic("medium");
        renderInventory();
      } catch (error) {
        toast(error.message);
        button.disabled = false;
      }
    });
  });
}

/* ---------------- кошелёк ---------------- */
async function renderWallet() {
  const packs = STARS_PACKS.map(
    (amount) => '<button class="btn btn-ghost" data-pack="' + amount + '">' + amount + " ⭐</button>"
  ).join("");

  view.innerHTML =
    '<div class="section-title"><h2>Кошелёк</h2><span>звёзды Telegram</span></div>' +
    '<div class="card" style="text-align:center;padding:22px 16px">' +
    '<div class="brand-sub">Баланс</div>' +
    '<div style="font-size:38px;font-weight:800;letter-spacing:-0.03em;margin:4px 0 2px">' +
    money(state.balance) +
    " <span style='color:var(--gold)'>★</span></div>" +
    '<div class="brand-sub">зачисление автоматическое после оплаты</div></div>' +
    '<div class="section-title"><h2>Пополнить</h2><span>оплата в Telegram</span></div>' +
    '<div class="grid-2">' + packs + "</div>" +
    '<div class="notice">Нажмите сумму — откроется бот со счётом. После оплаты звёзды придут на баланс сами.</div>' +
    '<div class="section-title"><h2>Вывод</h2><span>минимум 50 ⭐</span></div>' +
    '<div class="card"><div class="field"><label>Сумма вывода</label>' +
    '<input id="withdrawAmount" type="number" min="50" step="10" value="50" inputmode="numeric" /></div>' +
    '<button class="btn btn-ghost" id="withdrawBtn">Создать заявку</button>' +
    '<div class="brand-sub" style="margin-top:8px">Выплаты обрабатываются вручную, обычно в течение дня.</div></div>' +
    '<div class="section-title"><h2>История</h2><span id="historyCount">—</span></div>' +
    '<div class="card" id="historyBox"><div class="empty">Загружаем…</div></div>';

  view.querySelectorAll("[data-pack]").forEach((button) => {
    button.addEventListener("click", () => openBot("dep_" + button.dataset.pack));
  });

  const withdraw = document.getElementById("withdrawBtn");
  withdraw.addEventListener("click", async () => {
    if (!state.me) return toast("Откройте приложение через Telegram");
    const amount = Number(document.getElementById("withdrawAmount").value) || 0;
    if (amount < 50) return toast("Минимум 50 ⭐");
    withdraw.disabled = true;
    try {
      await rpc("request_withdraw", { p_user_id: state.me.id, p_amount: amount });
      toast("Заявка на вывод создана");
      await refreshProfile(true);
      renderWallet();
    } catch (error) {
      toast(error.message);
      withdraw.disabled = false;
    }
  });

  loadHistory();
}

async function loadHistory() {
  const box = document.getElementById("historyBox");
  if (!box || !state.me) return;
  try {
    const rows = await rpc("recent_transactions", { p_user_id: state.me.id, p_limit: 25 });
    if (!rows || !rows.length) {
      box.innerHTML = '<div class="empty">Операций пока нет</div>';
      return;
    }
    const count = document.getElementById("historyCount");
    if (count) count.textContent = rows.length + " записей";
    box.innerHTML = rows
      .map((tx) => {
        const incoming = String(tx.tx_type).indexOf("deposit") === 0 || tx.tx_type === "admin_credit";
        const label = TX_LABELS[tx.tx_type] || tx.tx_type;
        const date = new Date(tx.created_at);
        const stamp =
          String(date.getDate()).padStart(2, "0") +
          "." +
          String(date.getMonth() + 1).padStart(2, "0") +
          " " +
          String(date.getHours()).padStart(2, "0") +
          ":" +
          String(date.getMinutes()).padStart(2, "0");
        return (
          '<div class="row"><div class="row-main"><b>' +
          escapeHtml(label) +
          "</b><span>" + stamp + " · " + (TX_STATUS[tx.status] || tx.status) + "</span></div>" +
          '<div class="' + (incoming ? "amount-plus" : "amount-minus") + '">' +
          (incoming ? "+" : "−") + money(tx.amount) + " ⭐</div></div>"
        );
      })
      .join("");
  } catch (error) {
    box.innerHTML = '<div class="empty">' + escapeHtml(error.message) + "</div>";
  }
}

/* ---------------- профиль ---------------- */
function renderProfile() {
  const user = state.profile ? state.profile.user : null;
  const name = state.me ? state.me.name : "Гость";
  const refs = state.profile ? state.profile.refs : 0;
  const items = state.profile ? state.profile.items : 0;
  const wagered = user ? user.wagered : 0;

  const ownerPhoto = OWNER.photo
    ? '<img src="' + OWNER.photo + '" alt="" style="width:52px;height:52px;border-radius:16px;object-fit:cover" />'
    : '<span class="brand-mark" style="width:52px;height:52px;border-radius:16px;font-size:16px">' +
      initials(OWNER.name) +
      "</span>";

  const myPhoto = state.me && state.me.photo;
  const handle = state.me && state.me.username ? "@" + state.me.username + " · " : "";
  const myAvatar = myPhoto
    ? '<img class="avatar" src="' + escapeHtml(myPhoto) + '" alt="" />'
    : '<span class="avatar">' + initials(name) + "</span>";

  view.innerHTML =
    '<div class="profile-head">' + myAvatar +
    '<div><div style="font-size:16px;font-weight:700">' + escapeHtml(name) +
    '</div><div class="brand-sub">' + escapeHtml(handle) + "ID: " + (state.me ? state.me.id : "—") +
    "</div></div></div>" +
    '<div class="stats">' +
    '<div class="stat"><b>' + money(state.balance) + " ⭐</b><span>баланс</span></div>" +
    '<div class="stat"><b>' + money(wagered) + " ⭐</b><span>оборот ставок</span></div>" +
    '<div class="stat"><b>' + money(refs) + "</b><span>рефералов</span></div>" +
    '<div class="stat"><b>' + money(items) + "</b><span>предметов</span></div></div>" +
    '<div class="section-title"><h2>Реферальная ссылка</h2><span>10% с пополнений</span></div>' +
    '<div class="ref-link" id="refLink">https://t.me/' + BOT_USERNAME + "?start=ref" +
    (state.me ? state.me.id : "") + "</div>" +
    '<button class="btn btn-ghost" id="copyRef" style="margin-top:10px">Скопировать ссылку</button>' +
    '<div class="section-title"><h2>Проект</h2><span>команда</span></div>' +
    '<div class="owner-card">' + ownerPhoto +
    "<div><div class='name'>" + escapeHtml(OWNER.name) + "</div>" +
    "<div class='role'>" + escapeHtml(OWNER.role) + "</div>" +
    "<div class='note'>" + escapeHtml(OWNER.note) + "</div></div></div>" +
    '<div class="section-title"><h2>Помощь</h2><span>поддержка</span></div>' +
    '<div class="card"><div class="brand-sub">Вопросы по платежам и выводу: ' + SUPPORT_USERNAME + "</div></div>";

  const copy = document.getElementById("copyRef");
  if (copy) {
    copy.addEventListener("click", async () => {
      const link = document.getElementById("refLink").textContent;
      try {
        await navigator.clipboard.writeText(link);
        toast("Ссылка скопирована");
      } catch (error) {
        toast(link);
      }
    });
  }
}

/* ---------------- шторка ---------------- */
function openSheet(html) {
  sheetCard.innerHTML = html;
  sheet.hidden = false;
  haptic("light");
}

function closeSheet() {
  sheet.hidden = true;
  sheetCard.innerHTML = "";
}

window.closeSheet = closeSheet;

boot();