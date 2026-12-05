import fs from "node:fs";

const USERNAME = "0DataDan";
const TOKEN = process.env.GITHUB_TOKEN;

if (!TOKEN) {
  console.error("Missing GITHUB_TOKEN environment variable.");
  process.exit(1);
}

const QUERY = `
query($login: String!) {
  user(login: $login) {
    contributionsCollection {
      contributionCalendar {
        totalContributions
      }
    }
    repositories(first: 30, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, orderBy: {field: PUSHED_AT, direction: DESC}) {
      nodes {
        name
        languages(first: 10, orderBy: {field: SIZE, direction: DESC}) {
          edges {
            size
            node { name }
          }
        }
        defaultBranchRef {
          target {
            ... on Commit {
              history(first: 6) {
                nodes {
                  oid
                  messageHeadline
                  committedDate
                }
              }
            }
          }
        }
      }
    }
  }
}
`;

const REPO_ALIASES = {
  "0datadan.github.io": "portfolio",
  "universe-explorer": "nova",
};

const escapeXml = (str) =>
  str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const truncate = (str, max) =>
  str.length > max ? `${str.slice(0, max - 1).trimEnd()}…` : str;

async function main() {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "0DataDan-Telemetry-Sync",
    },
    body: JSON.stringify({ query: QUERY, variables: { login: USERNAME } }),
  });

  if (!res.ok) {
    throw new Error(`GitHub API error: ${res.status} ${await res.text()}`);
  }

  const json = await res.json();
  if (json.errors) {
    throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  }

  const user = json.data.user;
  const totalContribs = user.contributionsCollection.contributionCalendar.totalContributions;
  const repos = user.repositories.nodes;

  // 1. Aggregate language byte sizes across all non-fork public repos
  const langTotals = new Map();
  for (const repo of repos) {
    for (const edge of repo.languages?.edges ?? []) {
      const name = edge.node.name;
      langTotals.set(name, (langTotals.get(name) ?? 0) + edge.size);
    }
  }

  const topLangs = [...langTotals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);

  const topSum = topLangs.reduce((acc, [, size]) => acc + size, 0) || 1;
  const langBars = topLangs.map(([name, size], idx) => {
    const pct = Math.max(1, Math.round((size / topSum) * 100));
    return { name, pct, width: Math.max(6, Math.round((pct / 100) * 300)), idx };
  });

  // Normalize percentages to sum cleanly to 100%
  if (langBars.length > 0) {
    const diff = 100 - langBars.reduce((acc, l) => acc + l.pct, 0);
    langBars[0].pct += diff;
    langBars[0].width = Math.max(6, Math.round((langBars[0].pct / 100) * 300));
  }

  // 2. Collect and sort recent commits (ignoring bot sync commits)
  const commits = [];
  for (const repo of repos) {
    const nodes = repo.defaultBranchRef?.target?.history?.nodes ?? [];
    for (const c of nodes) {
      if (c.messageHeadline.startsWith("chore: sync live telemetry")) continue;
      commits.push({
        sha: c.oid.slice(0, 7),
        repo: REPO_ALIASES[repo.name] ?? repo.name,
        message: c.messageHeadline.trim(),
        date: new Date(c.committedDate).getTime(),
      });
    }
  }

  commits.sort((a, b) => b.date - a.date);
  const recent = commits.slice(0, 8);

  const barFills = ["url(#bar1)", "url(#bar2)", "url(#bar3)", "#64748B"];
  const pctColors = ["#38BDF8", "#94A3B8", "#818CF8", "#64748B"];
  const shaColors = ["#38BDF8", "#5C9DF8", "#38BDF8", "#818CF8", "#38BDF8", "#818CF8", "#5C9DF8", "#64748B"];

  const langSvg = langBars
    .map((lang, i) => {
      const textY = 61 + i * 33;
      const barY = 68 + i * 33;
      return `
  <text x="36" y="${textY}" fill="#E2E8F0" font-size="11.5" font-weight="500" class="sans">${escapeXml(lang.name)}</text>
  <text x="336" y="${textY}" text-anchor="end" fill="${pctColors[i]}" font-size="10.5" class="mono">${lang.pct}%</text>
  <rect x="36" y="${barY}" width="300" height="5.5" rx="2.75" fill="#0F172A"/>
  <rect x="36" y="${barY}" width="${lang.width}" height="5.5" rx="2.75" fill="${barFills[i]}"/>`;
    })
    .join("\n");

  const loopHeight = recent.length * 22;
  const renderCommitSet = (yOffset) =>
    recent
      .map((c, i) => {
        const y = 66 + yOffset + i * 22;
        const maxMsg = Math.max(16, 52 - c.repo.length);
        const msg = escapeXml(truncate(c.message, maxMsg));
        const repoLabel = escapeXml(c.repo);
        return `      <text x="404" y="${y}"><tspan fill="${shaColors[i % shaColors.length]}">${c.sha}</tspan><tspan fill="#475569">  </tspan><tspan fill="#E2E8F0">${repoLabel}</tspan><tspan fill="#64748B"> · </tspan><tspan fill="#94A3B8">${msg}</tspan></text>`;
      })
      .join("\n");

  const year = new Date().getFullYear();

  const svg = `<svg width="900" height="192" viewBox="0 0 900 192" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="900" y2="192" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#060A12"/>
      <stop offset="55%" stop-color="#0A1222"/>
      <stop offset="100%" stop-color="#0D1928"/>
    </linearGradient>
    <linearGradient id="bar1" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#38BDF8"/>
      <stop offset="100%" stop-color="#0284C7"/>
    </linearGradient>
    <linearGradient id="bar2" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#5C9DF8"/>
      <stop offset="100%" stop-color="#3B82F6"/>
    </linearGradient>
    <linearGradient id="bar3" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#818CF8"/>
      <stop offset="100%" stop-color="#6366F1"/>
    </linearGradient>
    <linearGradient id="termFadeTop" x1="0" y1="47" x2="0" y2="63" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#050912" stop-opacity="1"/>
      <stop offset="100%" stop-color="#050912" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="termFadeBottom" x1="0" y1="152" x2="0" y2="171" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#050912" stop-opacity="0"/>
      <stop offset="100%" stop-color="#050912" stop-opacity="1"/>
    </linearGradient>
    <clipPath id="termClip">
      <rect x="391" y="47" width="472" height="124"/>
    </clipPath>
  </defs>

  <style>
    .mono { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    .sans { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif; }
    .log-scroll { animation: scrollLog 16s linear infinite; }
    .cursor { animation: blink 1.1s steps(1, end) infinite; }
    @keyframes scrollLog {
      0% { transform: translateY(0px); }
      100% { transform: translateY(-${loopHeight}px); }
    }
    @keyframes blink {
      0%, 49% { opacity: 1; }
      50%, 100% { opacity: 0; }
    }
  </style>

  <!-- Card Base -->
  <rect x="0.75" y="0.75" width="898.5" height="190.5" rx="12" fill="url(#bg)" stroke="#1E293B" stroke-width="1.25"/>

  <!-- LEFT COLUMN: Language Stack -->
  <text x="36" y="34" fill="#64748B" font-size="9.5" font-weight="600" letter-spacing="1.6" class="mono">LANGUAGE STACK</text>
  <text x="336" y="34" text-anchor="end" fill="#475569" font-size="9.5" font-weight="500" letter-spacing="1" class="mono">${totalContribs.toLocaleString("en-US")} CONTRIBS · ${year}</text>
${langSvg}

  <!-- Center Hairline Divider -->
  <line x1="364" y1="22" x2="364" y2="170" stroke="#1E293B" stroke-width="1"/>

  <!-- RIGHT COLUMN: Scrolling git log Terminal -->
  <rect x="390" y="20" width="474" height="152" rx="8" fill="#050912" stroke="#1E293B" stroke-width="1"/>
  <line x1="390" y1="46" x2="864" y2="46" stroke="#1E293B" stroke-width="1"/>

  <!-- Terminal Header Prompt + Live Cursor -->
  <text x="404" y="37" font-size="10.5" class="mono">
    <tspan fill="#38BDF8">$</tspan>
    <tspan fill="#94A3B8"> git log --oneline</tspan>
  </text>
  <rect x="536" y="27.5" width="6" height="11" rx="1" fill="#38BDF8" class="cursor"/>
  <text x="850" y="37" text-anchor="end" fill="#475569" font-size="10" letter-spacing="0.8" class="mono">main</text>

  <!-- Clipped Scrolling Log Viewport -->
  <g clip-path="url(#termClip)">
    <g class="log-scroll mono" font-size="10.5">
${renderCommitSet(0)}
${renderCommitSet(loopHeight)}
    </g>
    <rect x="391" y="47" width="472" height="16" fill="url(#termFadeTop)"/>
    <rect x="391" y="152" width="472" height="19" fill="url(#termFadeBottom)"/>
  </g>
</svg>
`;

  fs.writeFileSync("assets/telemetry.svg", svg, "utf8");
  console.log(`Updated assets/telemetry.svg (${totalContribs} contribs, ${recent.length} commits).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
