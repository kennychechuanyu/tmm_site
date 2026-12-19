type Person = {
  id: string;
  name: string;
  institution: string;
  group?: string;
  interests?: string;
};

const normalize = (value: string) => value.normalize("NFKD")
  .replace(/\p{M}/gu, "").toLowerCase().replace(/ß/g, "ss").replace(/['’]/g, "")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function matches(people: Person[], query: string) {
  const terms = query.split(" ");
  const results = [];
  for (const person of people) {
    const name = normalize(person.name);
    const words = name.split(" ");
    const compactName = name.replaceAll(" ", "");
    const affiliation = [person.group, person.institution].filter(Boolean).join(" · ");
    const identity = name + " " + normalize(affiliation);
    const interests = normalize(person.interests || "");
    const extra = terms.filter(term => !identity.includes(term) && !compactName.includes(term));
    if (!extra.every(term => interests.includes(term))) continue;
    const rank = compactName === query.replaceAll(" ", "") ? 0
      : terms.every(term => words.includes(term)) ? 1
      : terms.every(term => words.some(word => word.startsWith(term))) ? 2
      : terms.every(term => compactName.includes(term)) ? 3
      : extra.length ? 5 : 4;
    if (/^[a-z]$/.test(query) && rank > 2) continue;
    results.push({ person, rank, detail: extra.length ? person.interests : affiliation });
  }
  return results.sort((a, b) => a.rank - b.rank || a.person.name.localeCompare(b.person.name));
}

// Keep names out of the static index. Fetch the public roster once per open
// dialog and match locally, without sending the query or any sign-in cookies.
export function attachPeopleSearch(modal: HTMLDialogElement) {
  const input = modal.querySelector<HTMLInputElement>(".pagefind-ui__search-input");
  const drawer = modal.querySelector(".pagefind-ui__drawer");
  if (!input || !drawer) return;
  const section = document.createElement("section");
  section.className = "search-people";
  section.setAttribute("aria-label", "People");
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const list = document.createElement("ul");
  const more = document.createElement("button");
  more.type = "button";
  more.className = "link";
  more.hidden = true;
  section.append(status, list, more);
  drawer.before(section);

  let roster: Person[] | undefined;
  let request: AbortController | undefined;
  let limit = 4;
  const clear = () => {
    status.textContent = "";
    list.replaceChildren();
    more.hidden = true;
    limit = 4;
  };
  const refresh = async (): Promise<void> => {
    const query = normalize(input.value);
    if (!modal.open || !query) return clear();
    if (!roster) {
      if (request) return;
      const controller = new AbortController();
      request = controller;
      status.textContent = "Searching people…";
      try {
        const response = await fetch("/api/members", {
          method: "POST",
          credentials: "omit",
          cache: "no-store",
          redirect: "error",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "directory", publicOnly: true }),
          signal: controller.signal,
        });
        if (!response.ok) throw Error();
        const { people } = await response.json();
        if (!Array.isArray(people)) throw Error();
        if (controller.signal.aborted) return;
        roster = people;
      } catch {
        if (!controller.signal.aborted && normalize(input.value))
          status.textContent = "People search is temporarily unavailable.";
        return;
      } finally {
        if (request === controller) request = undefined;
      }
      // Input may have changed while the directory was loading.
      return refresh();
    }

    const found = matches(roster, query);
    status.textContent = found.length ? `People (${found.length})` : "";
    list.replaceChildren();
    for (const { person, detail } of found.slice(0, limit)) {
      const li = document.createElement("li");
      const link = document.createElement("a");
      link.href = "/people/#person/" + encodeURIComponent(person.id);
      link.textContent = person.name;
      if (detail) {
        const description = document.createElement("span");
        description.textContent = detail;
        link.append(description);
      }
      li.append(link);
      list.append(li);
    }
    more.hidden = found.length <= limit;
    more.textContent = "Show more people";
  };
  more.addEventListener("click", () => {
    const firstNew = limit;
    limit += 8;
    void refresh();
    list.querySelectorAll("a")[firstNew]?.focus({ preventScroll: true });
  });
  input.addEventListener("input", () => {
    limit = 4;
    void refresh();
  });
  modal.querySelector(".pagefind-ui__search-clear")?.addEventListener("click", clear);
  function reset() {
    request?.abort();
    request = undefined;
    roster = undefined;
    clear();
  }
  // A queued close event can arrive after the next search has already started.
  modal.addEventListener("close", () => {
    if (!modal.open) reset();
  });
  window.addEventListener("pagehide", reset);
  return () => {
    reset();
    return refresh();
  };
}
