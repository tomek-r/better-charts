/** Helpers shared by the profiler measurement and report scripts. */

/** Escapes text for interpolation into the HTML reports. */
const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[char],
  );

/** Opens the trade panel and returns the order ticket once it is visible. */
async function openOrderTicket(page, expect) {
  await page.getByRole("button", { name: "Toggle trade panel" }).click();
  const ticket = page.getByRole("region", {
    name: "Order ticket",
    exact: true,
  });
  await expect(ticket).toBeVisible();
  return ticket;
}

/** Waits two animation frames so a state change has rendered and committed. */
async function settle(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
}

module.exports = { escapeHtml, openOrderTicket, settle };
