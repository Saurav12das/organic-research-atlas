// About and contact: why the atlas exists, what it is for, how to join the network, and who to write to.
import { $, html, setHTML, plural, icon } from "../lib/util.js";
import { hero, domainIcon, domainShort, siteFoot } from "../lib/present.js";

// The person to write to. Shown exactly as the steward asked for it to appear.
const CONTACT = {
  name: "Saurav Das",
  role: "Director, Farming Systems Trial",
  institution: "Rodale Institute",
  place: "Kutztown, Pennsylvania",
  email: "saurav.das@rodaleinstitute.org",
  orcid: "0000-0003-2582-4594",
  personId: "saurav-das",
  trialId: "rodale-fst",
};

// Authorship of the platform, kept apart from the trial role above. A credit, not a statement of
// legal ownership: findings, trial records and papers stay credited to the sources they come from.
const CREDIT = {
  line: "Organic Research Atlas created and developed by Saurav Das.",
  short: "Creator and developer, Organic Research Atlas",
};

// Every outcome domain sits in one of three strands. Crop yield counts as food: it is how much food a system grows.
const STRANDS = [
  {
    key: "food", title: "Food", tone: "clover",
    question: "How much is grown, what is in it, and what eating it does to health.",
    domains: ["Crop yield", "Food composition", "Human health & biomarkers"],
  },
  {
    key: "environment", title: "Environment", tone: "field",
    question: "What farming does to soil, water, climate and the life around a field.",
    domains: ["Soil carbon & quality", "Nutrient cycling", "Greenhouse gases", "Biodiversity", "Pest & weed ecology"],
  },
  {
    key: "society", title: "Society", tone: "straw",
    question: "Who carries the costs and the benefits: farm income, labour and risk.",
    domains: ["Farm economics"],
  },
];

const GOALS = [
  {
    glyph: "link", title: "Connection",
    body: "Link studies, findings and the people behind them across trials and countries, so a result from one site can be checked against another.",
    link: { href: "?view=connections", nav: "connections", label: "See the connections" },
  },
  {
    glyph: "book", title: "Communication",
    body: "Say what each study found in plain words, with its number whichever way it points and its main caveat, so farmers, researchers, policymakers and anyone who eats read the same evidence.",
    link: { href: "?view=evidence", nav: "evidence", label: "Read the evidence" },
  },
  {
    glyph: "people", title: "Networking",
    body: "Help researchers, trial stewards and partners find each other, share data and methods, and plan work that no single trial can do alone.",
    link: { href: "?view=network", nav: "network", label: "Meet the people" },
  },
];

const JOIN_FORM = "issues/new?template=add-researcher.yml";

export function mount({ atlas, root }) {
  const el = $("#about-root", root);
  const repo = "https://github.com/" + ((window.ATLAS_CONFIG || {}).githubRepo || "Saurav12das/organic-research-atlas");
  const mailto = `mailto:${CONTACT.email}?subject=${encodeURIComponent("Organic Research Atlas")}`;
  const person = atlas.people.get(CONTACT.personId);
  const trial = atlas.projectList.find((p) => p.id === CONTACT.trialId);

  // Count each strand from the loaded dataset, so the page never disagrees with the Evidence view.
  const strandOf = new Map(STRANDS.flatMap((s) => s.domains.map((d) => [d, s.key])));
  const strands = STRANDS.map((s) => {
    const findings = atlas.evidence.filter((e) => strandOf.get(e.outcome_domain) === s.key);
    return {
      ...s,
      findings: findings.length,
      studies: new Set(findings.map((e) => e.project.id)).size,
      byDomain: s.domains.map((d) => ({ d, n: findings.filter((e) => e.outcome_domain === d).length })).filter((x) => x.n),
    };
  });
  const total = atlas.evidence.length;
  const unplaced = total - strands.reduce((n, s) => n + s.findings, 0);
  const touched = atlas.projectList.map((p) => new Set(p.findings.map((e) => strandOf.get(e.outcome_domain)).filter(Boolean)));
  const crossing = touched.filter((set) => set.size >= 2).length;
  const allThree = touched.filter((set) => set.size === 3).length;
  const thinnest = [...strands].sort((a, b) => a.findings - b.findings)[0];
  const share = (n) => Math.round((100 * n) / Math.max(1, total));

  setHTML(el, html`
    ${hero({
      kind: "about",
      kicker: "About and contact",
      title: "Connecting the dots between food, environment and society",
      lead: html`More and more people ask how their food is grown, what farming does to soil, water and climate, and who
        carries the costs. The answers sit in long-term trials, cohort studies and farm budgets spread across journals and
        institutions. This atlas puts them side by side, each with its caveat, so the <b>connections</b> between them can be
        seen and the people behind them can find each other.`,
      stats: [
        { value: atlas.projectList.length, label: "studies", tone: "field", href: "?view=trials", nav: "trials" },
        { value: total, label: "findings", tone: "clover", href: "?view=evidence", nav: "evidence" },
        { value: atlas.peopleList.length, label: "researchers", tone: "cool", href: "?view=network", nav: "network" },
        { value: atlas.countries.length, label: "countries", tone: "straw" },
      ],
    })}
    <div class="page">
      <div class="about-layout">
        <div class="about-main">
          <section class="block" aria-labelledby="about-strands">
            <div class="block-head"><div>
              <h2 id="about-strands">Three questions, one evidence base</h2>
              <p>Every finding in the atlas belongs to one of three strands. The counts below come from the current dataset.</p>
            </div></div>
            <div class="strands">
              ${strands.map((s) => html`
                <article class="strand strand--${s.tone}">
                  <p class="kicker">${s.title}</p>
                  <p class="strand-q">${s.question}</p>
                  <p class="strand-n"><b>${s.findings}</b> <span>${s.findings === 1 ? "finding" : "findings"} from ${plural(s.studies, "study", "studies")}, ${share(s.findings)}% of all</span></p>
                  <span class="strand-bar" aria-hidden="true"><i style="width:${share(s.findings)}%"></i></span>
                  <ul class="strand-domains">
                    ${s.byDomain.map(({ d, n }) => html`<li><a href="?view=evidence&outcome=${encodeURIComponent(d)}" data-nav="evidence">${domainIcon(d)}${domainShort(d)}</a><span>${n}</span></li>`)}
                  </ul>
                </article>`)}
            </div>
            <p class="about-read">
              ${plural(crossing, "study", "studies")} of ${atlas.projectList.length} report findings in more than one strand,
              and ${allThree ? plural(allThree, "study", "studies") : "none"} in all three. ${thinnest.title} is the thinnest strand,
              with ${plural(thinnest.findings, "finding")}: one reason the network matters is to bring in the work that fills it.
              ${unplaced ? html` ${plural(unplaced, "finding")} sit outside the three strands.` : ""}
            </p>
          </section>

          <section class="block" aria-labelledby="about-goals">
            <div class="block-head"><div>
              <h2 id="about-goals">What the atlas is for</h2>
              <p>The goal is to bring connection, communication and networking to long-term research, to reach goals that are bigger than any one trial.</p>
            </div></div>
            <div class="goals">
              ${GOALS.map((g) => html`
                <article class="goal">
                  <span class="goal-icon" aria-hidden="true">${icon(g.glyph)}</span>
                  <h3>${g.title}</h3>
                  <p>${g.body}</p>
                  <a href="${g.link.href}" data-nav="${g.link.nav}">${g.link.label}</a>
                </article>`)}
            </div>
          </section>

          <section class="block join" aria-labelledby="about-join">
            <h2 id="about-join">Want to know more? Join the network and send a mail.</h2>
            <p>Researchers, trial stewards, farmers and partners are all welcome. To join, send your name, affiliation and the
              studies you work on; once they are checked against a public source, you appear in the People directory. A mail
              is the quickest way to ask a question, propose a collaboration or share data.</p>
            <div class="btn-row">
              <a class="btn btn-primary" href="${mailto}">${icon("mail")}Send a mail</a>
              <a class="btn" href="${repo}/${JOIN_FORM}" target="_blank" rel="noopener">${icon("people")}Join the network</a>
              <a class="btn" href="?view=contribute" data-nav="contribute">${icon("plus")}Add a study</a>
            </div>
            <p class="join-note">Join the network opens a short GitHub form (choose “Submit my own network profile”). No GitHub account? Send a mail instead.</p>
          </section>

          <section class="block about-credit" aria-labelledby="about-credit">
            <h2 id="about-credit">Credits</h2>
            <p><b>${CREDIT.line}</b> Every finding, trial record and paper in the atlas is credited to the source it comes from.</p>
          </section>
        </div>

        <aside class="about-aside" aria-labelledby="about-contact">
          <div class="contact-card">
            <p class="kicker" id="about-contact">Contact</p>
            <h2>${CONTACT.name}</h2>
            <p class="contact-credit">${CREDIT.short}</p>
            <p class="contact-role">${CONTACT.role}<br>${CONTACT.institution}<br>${CONTACT.place}</p>
            <dl class="facts">
              <dt>Email</dt><dd><a href="${mailto}">${CONTACT.email}</a></dd>
              <dt>ORCID</dt><dd><a class="ext" href="https://orcid.org/${CONTACT.orcid}" target="_blank" rel="noopener">${CONTACT.orcid}</a></dd>
            </dl>
            <div class="btn-row">
              <a class="btn btn-primary" href="${mailto}">${icon("mail")}Send a mail</a>
              ${person ? html`<a class="btn" href="?view=network&person=${person.id}" data-nav="network">Profile</a>` : ""}
            </div>
            ${trial ? html`<p class="contact-trial">Steward of the <a href="${trial.page_url || "?trial=" + trial.id}">${trial.name}</a>, which has
              ${plural(trial.findings.length, "finding")} and ${plural(trial.pubs.length, "archived paper")} in the atlas.</p>` : ""}
          </div>
        </aside>
      </div>
    </div>
    ${siteFoot(atlas)}`);

  return { show() {} };
}
