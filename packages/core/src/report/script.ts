/** Runs inside the report page. It must not contain a closing script tag. */
export const script = `
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const show = (player, position) => {
  const shots = $$("[data-shot]", player);
  const at = Math.min(Math.max(position, 1), shots.length);
  player.dataset.at = at;
  const video = player.querySelector("video");
  if (video) { video.pause(); video.hidden = true; player.querySelector("[data-video]").textContent = "Watch video"; }
  for (const shot of shots) shot.hidden = Number(shot.dataset.shot) !== at;
  for (const step of $$("[data-go]", player)) {
    if (Number(step.dataset.go) === at) { step.setAttribute("aria-current", "step"); step.scrollIntoView({ block: "nearest" }); }
    else step.removeAttribute("aria-current");
  }
  player.querySelector(".count").textContent = "Step " + at + " of " + shots.length;
};
for (const opener of $$("[data-player]")) opener.addEventListener("click", () => {
  const player = document.getElementById(opener.dataset.player);
  player.showModal();
  player.querySelector("[data-move='1']").focus();
  show(player, Number(opener.dataset.step));
});
for (const player of $$("dialog")) {
  const move = (by) => show(player, Number(player.dataset.at) + by);
  player.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (event.target === player || button?.matches("[data-close]")) return player.close();
    if (button?.dataset.move) return move(Number(button.dataset.move));
    if (button?.dataset.go) return show(player, Number(button.dataset.go));
    if (button?.matches("[data-video]")) {
      const video = player.querySelector("video");
      if (!video.hidden) return show(player, Number(player.dataset.at));
      for (const shot of $$("[data-shot]", player)) shot.hidden = true;
      video.hidden = false; button.textContent = "Show steps"; video.play().catch(() => {});
    }
  });
  player.addEventListener("keydown", (event) => {
    if (event.target.matches("video")) return;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") { event.preventDefault(); move(1); }
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") { event.preventDefault(); move(-1); }
  });
  player.addEventListener("close", () => player.querySelector("video")?.pause());
}
for (const button of $$("[data-copy]")) button.addEventListener("click", async () => {
  const text = button.parentElement.querySelector("pre");
  try { await navigator.clipboard.writeText(text.textContent); button.textContent = "Copied"; }
  catch { getSelection().selectAllChildren(text); button.textContent = "Selected, now press copy"; }
});
document.querySelector("time").textContent = new Date(document.querySelector("time").dateTime).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
// On a phone the film scrolls sideways, so start where the trouble is.
for (const film of $$(".film")) {
  const trouble = film.querySelector(".trouble");
  if (!trouble) continue;
  // The pictures have no width until they are loaded.
  const pictures = $$("img", film);
  for (const picture of pictures) picture.loading = "eager";
  Promise.allSettled(pictures.map((picture) => picture.decode())).then(() => {
    film.scrollLeft += trouble.getBoundingClientRect().left - film.getBoundingClientRect().left - 60;
  });
}
`;
