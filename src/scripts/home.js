const zone = "America/Los_Angeles";
const date = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
  timeZone: zone,
});
const time = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: zone,
  timeZoneName: "short",
});
function updateClock() {
  const now = new Date();
  document
    .querySelectorAll("[data-date]")
    .forEach((el) => (el.textContent = date.format(now)));
  document
    .querySelectorAll("[data-clock]")
    .forEach((el) => (el.textContent = time.format(now)));
}

const menu = document.querySelector("details");
document.addEventListener("click", (e) => {
  if (!menu.contains(e.target) || e.target.closest("a")) menu.open = false;
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") menu.open = false;
});
const dialog = document.querySelector("dialog"),
  query = document.querySelector("#query"),
  results = document.querySelector("#results");
function search() {
  const term = query.value.trim().toLowerCase();
  results.replaceChildren();
  if (!term) {
    results.textContent = "Search stories, events and resident resources.";
    return;
  }
  const seen = new Set();
  for (const a of document.querySelectorAll("main a")) {
    if (a.closest("[hidden]") || seen.has(a.href)) continue;
    const scope = a.closest("article,.event") || a;
    const section =
      a.closest("section")?.querySelector("h2")?.textContent || "";
    if (!(scope.textContent + " " + section).toLowerCase().includes(term))
      continue;
    const row = document.createElement("a");
    row.href = a.href;
    row.textContent = a.textContent;
    results.append(row);
    seen.add(a.href);
  }
  if (!seen.size)
    results.textContent = "No homepage matches. Try another word.";
}
document.querySelector("#find").onclick = () => {
  dialog.showModal();
  search();
  query.focus();
};
query.oninput = search;
results.onclick = () => dialog.close();
function refresh() {
  updateClock();
  const now = new Date();
  const daily = document.querySelector("#daily");
  daily.href = "https://www.westcovina.gov/Calendar.aspx";
  daily.textContent = "Today’s events";
  let next;
  for (const event of document.querySelectorAll(".event")) {
    const end = new Date(event.dataset.end);
    event.hidden = end <= now;
    if (!event.hidden && !next) next = event;
    if (!event.hidden && date.format(end) === date.format(now)) {
      daily.href = "#events";
      daily.textContent =
        "Today · " + event.querySelector("p").textContent.split(" · ")[1];
    }
  }
  document.querySelector(".hint").textContent = next
    ? "Confirm times with the city before heading out."
    : "Check the city calendar for new listings.";
}
refresh();
setInterval(refresh, 15000);
