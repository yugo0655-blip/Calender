const monthGrid = document.getElementById("monthGrid");
const miniGrid = document.getElementById("miniGrid");
const monthTitle = document.getElementById("monthTitle");
const miniTitle = document.getElementById("miniTitle");
const dialog = document.getElementById("eventDialog");
const form = document.getElementById("eventForm");
const titleInput = document.getElementById("eventTitle");
const dateInput = document.getElementById("eventDate");
const categoryInput = document.getElementById("eventCategory");
const startTimeInput = document.getElementById("eventStartTime");
const endTimeInput = document.getElementById("eventEndTime");
const deleteButton = document.getElementById("deleteEvent");
const monthWeekdays = document.getElementById("monthWeekdays");
const weekView = document.getElementById("weekView");
const weekHeader = document.getElementById("weekHeader");
const timeColumn = document.getElementById("timeColumn");
const weekColumns = document.getElementById("weekColumns");
const weekLabel = document.getElementById("weekLabel");
const weekPrompt = document.getElementById("weekPrompt");
const weekScroll = document.getElementById("weekScroll");
const categoryFilters = new Map(
  [...document.querySelectorAll("[data-category-filter]")].map((input) => [
    input.dataset.categoryFilter,
    input
  ])
);

const today = new Date();
let viewDate = new Date(today.getFullYear(), today.getMonth(), 1);
let selectedDate = new Date(today);
let hasSelectedDate = false;
let editingId = null;
let events;

const initialEvents = [
  {
    id: "club-gamma-2026-12-17",
    title: "部活 γ",
    date: "2026-12-17",
    category: "personal",
    startTime: "14:30",
    endTime: "16:30"
  },
  {
    id: "club-gamma-2026-12-21",
    title: "部活 γ",
    date: "2026-12-21",
    category: "personal",
    startTime: "14:30",
    endTime: "16:30"
  },
  {
    id: "club-gamma-match-2026-12-22",
    title: "部活 γ（試合会場）",
    date: "2026-12-22",
    category: "personal",
    startTime: "08:30",
    endTime: "12:30"
  },
  {
    id: "club-gamma-match-2026-12-23",
    title: "部活 γ（試合会場）",
    date: "2026-12-23",
    category: "personal",
    startTime: "12:30",
    endTime: "16:30"
  },
  {
    id: "club-gamma-2026-12-28",
    title: "部活 γ",
    date: "2026-12-28",
    category: "personal",
    startTime: "14:30",
    endTime: "16:30"
  },
  {
    id: "club-gamma-reserve-2027-01-06",
    title: "部内戦予備日（γ）",
    date: "2027-01-06",
    category: "personal",
    startTime: "08:30",
    endTime: "10:30"
  }
];

events = loadEvents();

function loadEvents() {
  try {
    const savedEvents = localStorage.getItem("calendar-events");
    if (savedEvents === null) {
      return initialEvents.map((event) => ({ ...event }));
    }

    const parsedEvents = JSON.parse(savedEvents);
    if (!Array.isArray(parsedEvents) || parsedEvents.length === 0) {
      return localStorage.getItem("calendar-events-cleared") === "true"
        ? []
        : initialEvents.map((event) => ({ ...event }));
    }
    return parsedEvents;
  } catch {
    return initialEvents.map((event) => ({ ...event }));
  }
}

function saveEvents() {
  localStorage.setItem("calendar-events", JSON.stringify(events));
  if (events.length === 0) {
    localStorage.setItem("calendar-events-cleared", "true");
  } else {
    localStorage.removeItem("calendar-events-cleared");
  }
}

function dateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function sameDay(a, b) {
  return dateKey(a) === dateKey(b);
}

function monthName(date) {
  return `${date.getFullYear()}年${date.getMonth() + 1}月`;
}

function isCategoryVisible(category) {
  return categoryFilters.get(category)?.checked ?? true;
}

function render() {
  monthTitle.textContent = monthName(viewDate);
  miniTitle.textContent = monthName(viewDate);
  renderMonth();
  renderWeek();
  renderMini();
}

function renderWeek() {
  weekPrompt.hidden = hasSelectedDate;
  weekHeader.hidden = !hasSelectedDate;
  weekScroll.hidden = !hasSelectedDate;
  if (!hasSelectedDate) {
    weekLabel.textContent = "";
    return;
  }

  const start = new Date(selectedDate);
  start.setDate(selectedDate.getDate() - ((selectedDate.getDay() + 6) % 7));
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  weekLabel.textContent = `${start.getMonth() + 1}月${start.getDate()}日 – ${end.getMonth() + 1}月${end.getDate()}日`;

  weekHeader.replaceChildren();
  for (let day = 0; day < 7; day++) {
    const date = new Date(start);
    date.setDate(start.getDate() + day);
    const label = document.createElement("span");
    label.textContent = `${["月", "火", "水", "木", "金", "土", "日"][day]} ${date.getDate()}`;
    if (sameDay(date, today)) label.classList.add("today");
    if (sameDay(date, selectedDate)) label.classList.add("selected");
    weekHeader.appendChild(label);
  }

  timeColumn.replaceChildren();
  for (let hour = 0; hour < 24; hour++) {
    const label = document.createElement("span");
    label.textContent = `${String(hour).padStart(2, "0")}:00`;
    timeColumn.appendChild(label);
  }

  weekColumns.replaceChildren();
  for (let hour = 0; hour < 24; hour++) {
    for (let day = 0; day < 7; day++) {
      const date = new Date(start);
      date.setDate(start.getDate() + day);
      const slot = document.createElement("button");
      slot.type = "button";
      slot.className = "hour-slot";
      if (sameDay(date, selectedDate)) slot.classList.add("selected-day");
      slot.setAttribute("aria-label", `${dateKey(date)} ${String(hour).padStart(2, "0")}:00`);
      slot.style.gridRow = String(hour + 1);
      slot.style.gridColumn = String(day + 1);
      const nextTime = hour === 23
        ? "23:59"
        : `${String(hour + 1).padStart(2, "0")}:00`;
      slot.addEventListener("click", () => openCreate(date, `${String(hour).padStart(2, "0")}:00`, nextTime));
      weekColumns.appendChild(slot);
    }
  }

  let firstEventStart = null;
  events.forEach((event) => {
    if (!isCategoryVisible(event.category)) return;
    if (!event.startTime) return;
    const date = new Date(`${event.date}T00:00:00`);
    const day = Math.floor((date - start) / 86400000);
    if (day < 0 || day > 6) return;
    const [hour, minute = "0"] = event.startTime.split(":").map(Number);
    const button = document.createElement("button");
    button.type = "button";
    button.className = `week-event ${event.category}`;
    button.textContent = `${event.startTime} ${event.title}`;
    button.title = `${event.startTime}-${event.endTime || ""} ${event.title}`;
    const startMinutes = hour * 60 + minute;
    const [endHour, endMinute = 0] = event.endTime
      ? event.endTime.split(":").map(Number)
      : [hour + 1, minute];
    const durationMinutes = endHour * 60 + endMinute - startMinutes;
    firstEventStart = firstEventStart === null
      ? startMinutes
      : Math.min(firstEventStart, startMinutes);
    button.style.left = `calc(${day * 100 / 7}% + 3px)`;
    button.style.width = `calc(${100 / 7}% - 6px)`;
    button.style.top = `${startMinutes * 56 / 60}px`;
    button.style.height = `${durationMinutes * 56 / 60}px`;
    button.addEventListener("click", () => openEdit(event));
    weekColumns.appendChild(button);
  });

  const scrollToMinutes = firstEventStart === null
    ? 8 * 60
    : Math.max(0, firstEventStart - 60);
  weekScroll.scrollTop = scrollToMinutes * 56 / 60;
}

function renderMonth() {
  monthGrid.replaceChildren();
  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const firstDay = new Date(year, month, 1);
  const gridStart = new Date(year, month, 1 - ((firstDay.getDay() + 6) % 7));

  for (let i = 0; i < 42; i++) {
    const date = new Date(gridStart);
    date.setDate(gridStart.getDate() + i);
    const cell = document.createElement("div");
    cell.className = `day-cell${date.getMonth() !== month ? " outside" : ""}`;
    cell.setAttribute("role", "gridcell");

    const number = document.createElement("button");
    number.type = "button";
    number.className = `day-number${sameDay(date, today) ? " today" : ""}`;
    if (dateKey(date) < dateKey(today)) number.classList.add("past");
    if (hasSelectedDate && sameDay(date, selectedDate)) number.classList.add("selected");
    number.textContent = date.getDate();
    number.addEventListener("click", () => {
      selectedDate = date;
      hasSelectedDate = true;
      viewDate = new Date(date.getFullYear(), date.getMonth(), 1);
      render();
    });
    cell.appendChild(number);

    events
      .filter((event) => event.date === dateKey(date) && isCategoryVisible(event.category))
      .sort((a, b) => (a.startTime || "").localeCompare(b.startTime || ""))
      .forEach((event) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `event ${event.category}`;
      button.textContent = event.startTime
        ? `${event.startTime} ${event.title}`
        : event.title;
      button.title = event.startTime
        ? `${event.startTime}${event.endTime ? `-${event.endTime}` : ""} ${event.title}`
        : event.title;
      button.addEventListener("click", () => openEdit(event));
      cell.appendChild(button);
      });

    monthGrid.appendChild(cell);
  }
}

function renderMini() {
  miniGrid.replaceChildren();
  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const firstDay = new Date(year, month, 1);
  const gridStart = new Date(year, month, 1 - ((firstDay.getDay() + 6) % 7));

  for (let i = 0; i < 42; i++) {
    const date = new Date(gridStart);
    date.setDate(gridStart.getDate() + i);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mini-day";
    if (date.getMonth() !== month) button.classList.add("outside");
    if (dateKey(date) < dateKey(today)) button.classList.add("past");
    if (sameDay(date, today)) button.classList.add("today");
    if (hasSelectedDate && sameDay(date, selectedDate)) button.classList.add("selected");
    button.textContent = date.getDate();
    button.addEventListener("click", () => {
      selectedDate = date;
      hasSelectedDate = true;
      viewDate = new Date(date.getFullYear(), date.getMonth(), 1);
      render();
    });
    miniGrid.appendChild(button);
  }
}

function openCreate(date, startTime = "09:00", endTime = "10:00") {
  editingId = null;
  document.getElementById("dialogTitle").textContent = "予定を追加";
  titleInput.value = "";
  dateInput.value = dateKey(date);
  categoryInput.value = "personal";
  startTimeInput.value = startTime;
  endTimeInput.value = endTime;
  deleteButton.hidden = true;
  dialog.showModal();
  titleInput.focus();
}

function openEdit(event) {
  editingId = event.id;
  document.getElementById("dialogTitle").textContent = "予定を編集";
  titleInput.value = event.title;
  dateInput.value = event.date;
  categoryInput.value = event.category;
  startTimeInput.value = event.startTime || "09:00";
  endTimeInput.value = event.endTime || "10:00";
  deleteButton.hidden = false;
  dialog.showModal();
  titleInput.focus();
}

document.getElementById("createButton").addEventListener("click", () => openCreate(selectedDate));
categoryFilters.forEach((checkbox) => checkbox.addEventListener("change", render));
document.getElementById("clearEventsButton").addEventListener("click", () => {
  if (events.length === 0) return;
  if (!window.confirm("保存されている予定をすべて削除します。この操作は取り消せません。")) return;
  events = [];
  saveEvents();
  render();
});
document.getElementById("dialogClose").addEventListener("click", () => dialog.close());
dialog.addEventListener("click", (event) => {
  if (event.target === dialog) dialog.close();
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  if (endTimeInput.value <= startTimeInput.value) {
    endTimeInput.setCustomValidity("終了時刻は開始時刻より後にしてください");
    endTimeInput.reportValidity();
    return;
  }
  endTimeInput.setCustomValidity("");

  if (editingId) {
    const item = events.find((entry) => entry.id === editingId);
    if (item) {
      item.title = titleInput.value.trim();
      item.date = dateInput.value;
      item.category = categoryInput.value;
      item.startTime = startTimeInput.value;
      item.endTime = endTimeInput.value;
    }
  } else {
    events.push({
      id: globalThis.crypto?.randomUUID ? crypto.randomUUID() : String(Date.now()),
      title: titleInput.value.trim(),
      date: dateInput.value,
      category: categoryInput.value,
      startTime: startTimeInput.value,
      endTime: endTimeInput.value
    });
  }
  saveEvents();
  const date = new Date(`${dateInput.value}T00:00:00`);
  selectedDate = date;
  hasSelectedDate = true;
  viewDate = new Date(date.getFullYear(), date.getMonth(), 1);
  dialog.close();
  render();
});

deleteButton.addEventListener("click", () => {
  events = events.filter((event) => event.id !== editingId);
  saveEvents();
  dialog.close();
  render();
});

window.addEventListener("calendar:import-events", (event) => {
  const candidates = event.detail;
  if (!Array.isArray(candidates)) return;

  const additions = candidates.filter((candidate) =>
    !events.some((existing) =>
      existing.category === "personal" &&
      existing.date === candidate.date &&
      existing.title === candidate.title &&
      (existing.startTime || "") === candidate.startTime &&
      (existing.endTime || "") === candidate.endTime
    )
  );
  const duplicateCount = candidates.length - additions.length;
  if (additions.length === 0) {
    window.alert("追加できる新しい予定がありません。読み取った予定はすでに登録されています。");
    return;
  }

  events.push(...additions.map((candidate) => ({
    id: globalThis.crypto?.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()),
    title: candidate.title,
    date: candidate.date,
    category: "personal",
    startTime: candidate.startTime,
    endTime: candidate.endTime
  })));
  saveEvents();

  selectedDate = new Date(`${additions[0].date}T00:00:00`);
  hasSelectedDate = true;
  viewDate = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1);
  render();
  window.alert(`${additions.length}件の予定を追加しました。${duplicateCount > 0 ? `（${duplicateCount}件は重複のためスキップ）` : ""}`);
});

startTimeInput.addEventListener("change", () => endTimeInput.setCustomValidity(""));
endTimeInput.addEventListener("change", () => endTimeInput.setCustomValidity(""));

document.getElementById("prevMonth").addEventListener("click", () => {
  viewDate = new Date(viewDate.getFullYear(), viewDate.getMonth() - 1, 1);
  selectedDate = new Date(viewDate);
  render();
});
document.getElementById("nextMonth").addEventListener("click", () => {
  viewDate = new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 1);
  selectedDate = new Date(viewDate);
  render();
});
document.getElementById("miniPrev").addEventListener("click", () => {
  viewDate = new Date(viewDate.getFullYear(), viewDate.getMonth() - 1, 1);
  selectedDate = new Date(viewDate);
  render();
});
document.getElementById("miniNext").addEventListener("click", () => {
  viewDate = new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 1);
  selectedDate = new Date(viewDate);
  render();
});
document.getElementById("todayButton").addEventListener("click", () => {
  selectedDate = new Date(today);
  hasSelectedDate = true;
  viewDate = new Date(today.getFullYear(), today.getMonth(), 1);
  render();
});

render();
