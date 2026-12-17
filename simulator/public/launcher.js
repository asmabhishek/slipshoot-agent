const notice = document.getElementById("notice");

try {
  const response = await fetch("/sim/providers");
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const items = (await response.json()).map(({ name, description, ui }) => {
    const item = document.createElement("li");
    const title = document.createElement("h2");
    const link = document.createElement("a");
    link.href = ui;
    link.textContent = name;
    title.append(link);
    const text = document.createElement("p");
    text.textContent = description;
    item.append(title, text);
    return item;
  });
  document.getElementById("providers").replaceChildren(...items);
  notice.textContent = `${items.length} channel simulator(s) available.`;
} catch (error) {
  notice.textContent = `Could not load channels: ${error.message}`;
  notice.classList.add("error");
}
