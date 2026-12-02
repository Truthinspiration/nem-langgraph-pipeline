import type { Plan, Role, WorkerOutput } from "@/pipeline/types";

/**
 * Pre-authored content for the scripted model. It is written to read like a
 * competent first pass, not to be a sourced study: every figure is an
 * illustrative estimate or a stated assumption.
 */
export interface ScriptedBrief {
  plan: Plan;
  work: Record<Role, WorkerOutput>;
  /** Shorter answers returned on the fallback path. */
  quickTake: Record<Role, WorkerOutput>;
  bottomLine: string;
}

const managedPostgres: ScriptedBrief = {
  plan: {
    restatement:
      "Decide whether a 12-person engineering team should stop running its own Postgres and move to a managed service, and on what conditions.",
    tasks: [
      {
        role: "research",
        question: "What are the realistic hosting options, and what does each give and take away?",
        focus: [
          "Self-hosted, cloud-managed, or a specialist Postgres platform",
          "What is lost: superuser, extensions, configuration",
          "How a migration is normally done",
        ],
      },
      {
        role: "risk",
        question: "What can go wrong if the team stays, and what can go wrong if it moves?",
        focus: ["Backup and failover risk today", "Cutover and data divergence", "Lock-in and loss of control"],
      },
      {
        role: "cost",
        question: "What does each path cost in money and engineering time over a year?",
        focus: ["Infrastructure premium", "Engineering hours spent on operations", "One-off migration effort"],
      },
    ],
  },
  work: {
    research: {
      summary:
        "There are three realistic options: keep self-hosting on VMs, move to the managed Postgres of the cloud already in use, or move to a specialist Postgres platform. For a 12-person team with no dedicated DBA, the cloud's managed service is the default unless a specific extension or setting blocks it.",
      findings: [
        {
          claim:
            "Managed services take over the work this team is least equipped to do well: backups with point-in-time recovery, minor-version patching, and failover to a standby.",
          evidence:
            "These are baseline features of mainstream managed Postgres offerings. Self-hosted, they are scripts and runbooks the team has to write, test and keep working.",
        },
        {
          claim:
            "What is given up is control: no superuser, no filesystem access, and only an allow-listed set of extensions and configuration parameters.",
          evidence:
            "Managed providers publish supported-extension lists. Anything outside the list, such as a custom C extension, cannot be installed.",
        },
        {
          claim:
            "Migration is a well-trodden path: logical replication to the new instance followed by a short cutover, rather than a long dump-and-restore outage.",
          evidence:
            "Logical replication is built into Postgres 10 and later. It needs a primary key on replicated tables and does not carry sequences or schema changes, so the cutover runbook has to handle both.",
        },
        {
          claim:
            "Team size is the deciding context: with 12 people and no database role, database operations compete directly with product work.",
          evidence:
            "Upgrades, restore drills and failover tests are recurring and interrupt-driven. With nobody owning them they tend to be deferred until an incident forces the issue.",
        },
      ],
      recommendation:
        "Move to the managed Postgres offering of the cloud you already run in, provided an inventory of extensions and settings finds no blockers. Do the inventory first: it takes about a day and it decides the question.",
      stance: "favour",
    },
    risk: {
      summary:
        "Staying self-hosted carries the larger risk for this team: an untested backup or a fumbled manual failover is a company-level event. Moving has real but bounded risks, concentrated in the cutover and in lock-in.",
      findings: [
        {
          claim:
            "The largest risk on the current path is silent backup failure: backups that have never been restored are not known to work.",
          evidence:
            "A restore drill is the only real test of a backup. Teams without a database owner rarely schedule one, so the first restore attempt tends to happen during an incident.",
        },
        {
          claim:
            "Cutover is the riskiest moment of a migration: writes that land on the old primary after the switch, or sequences left behind, cause data divergence.",
          evidence:
            "Logical replication does not copy sequence values. The runbook has to stop writes, sync sequences, verify row counts, and only then repoint the application.",
        },
        {
          claim:
            "Lock-in is moderate, not severe: the data and wire protocol stay standard Postgres, but provider-only features raise the exit cost if adopted.",
          evidence:
            "Sticking to stock Postgres features keeps pg_dump and logical replication available as exit paths. Proprietary proxies, auth integrations and storage engines do not come with you.",
        },
        {
          claim:
            "Some failure modes move out of the team's hands: maintenance windows and forced major-version upgrades happen on the provider's schedule.",
          evidence:
            "Managed providers set an end-of-support date for each major version and upgrade instances that stay past it.",
        },
      ],
      recommendation:
        "Accept the migration risk and contain it: rehearse the cutover against a production-sized copy, keep the old primary read-only for a week as a rollback path, and avoid provider-only features for the first six months.",
      stance: "favour",
    },
    cost: {
      summary:
        "Managed costs more on the invoice and less in engineering time. For a database of this size the infrastructure premium is small next to the hours it frees.",
      findings: [
        {
          claim:
            "Expect the managed instance to cost roughly 1.5 to 2 times the equivalent raw VMs, more with a high-availability standby.",
          evidence:
            "Illustrative estimate: a mid-size instance with a standby and 500 GB of storage is in the low thousands of dollars a year on VMs and about double that managed. Check current list prices before deciding.",
        },
        {
          claim: "The offsetting saving is engineering time: self-hosting done properly costs about half a day a week.",
          evidence:
            "Assumption: patching, backup verification, monitoring upkeep and upgrade planning average 4 hours a week. At a loaded cost of $100 an hour that is about $20,000 a year, several times the infrastructure premium.",
        },
        {
          claim: "The migration itself is a one-off cost of roughly two to four engineer-weeks.",
          evidence:
            "Breakdown: one week for the inventory and a replication rehearsal, one for the cutover runbook and dry run, and up to two for application changes and clean-up.",
        },
        {
          claim:
            "The costs that grow later are storage, backup retention and data transfer, not the instance itself.",
          evidence:
            "Managed pricing meters these separately. Retention beyond the default window and read replicas are the usual surprises on the bill.",
        },
      ],
      recommendation:
        "Budget for a higher infrastructure line and treat it as buying back about half a day of engineering a week. Set a billing alert on storage and transfer from day one.",
      stance: "favour",
    },
  },
  quickTake: {
    research: {
      summary:
        "Short version, without the full options analysis: managed Postgres is the usual choice for a small team without a DBA.",
      findings: [
        {
          claim:
            "Managed services handle backups, patching and failover, which a 12-person team is unlikely to do well by hand.",
          evidence: "",
        },
        { claim: "The trade is less control: no superuser and a fixed list of extensions.", evidence: "" },
      ],
      recommendation: "Lean towards managed, subject to an extension inventory.",
      stance: "favour",
    },
    risk: {
      summary: "Short version, without the full risk analysis: the present setup is riskier than the move.",
      findings: [
        { claim: "Untested backups on the self-hosted setup are the biggest risk today.", evidence: "" },
        { claim: "Cutover is the riskiest part of a move and needs a rehearsal.", evidence: "" },
      ],
      recommendation: "Rehearse the cutover and keep a rollback path for a week.",
      stance: "favour",
    },
    cost: {
      summary: "Short version, without a cost model: a higher invoice in exchange for engineering time.",
      findings: [
        {
          claim: "Managed costs more per month than raw VMs, typically well under double for a small database.",
          evidence: "",
        },
        {
          claim: "The saving is engineering time no longer spent on patching, backups and upgrades.",
          evidence: "",
        },
      ],
      recommendation: "Budget for a higher infrastructure line; get real quotes before committing.",
      stance: "favour",
    },
  },
  bottomLine:
    "Yes, move. For a 12-person team with no dedicated database owner, a managed Postgres service removes the operational work the team is least equipped to do, and it costs less than the engineering time it frees. Run an extension and settings inventory first. If it finds no blockers, migrate by logical replication with a rehearsed cutover and a one-week rollback window.",
};

const buyAuth: ScriptedBrief = {
  plan: {
    restatement:
      "Decide whether a 30-person startup should stop maintaining its own login system and adopt a hosted identity provider, and what to check before committing.",
    tasks: [
      {
        role: "research",
        question: "What does authentication actually involve, and what are the options for providing it?",
        focus: [
          "What sits around password login",
          "Enterprise single sign-on and provisioning",
          "Hosted provider, self-hosted identity server, or keep building",
        ],
      },
      {
        role: "risk",
        question: "Where does the security and dependency risk sit on each path?",
        focus: ["Quiet failures in home-built auth", "Provider outage", "User migration and lock-in"],
      },
      {
        role: "cost",
        question: "What does buying cost as the company grows, against the cost of building and maintaining?",
        focus: ["Pricing by active users and SSO connections", "Build effort", "Ongoing maintenance"],
      },
    ],
  },
  work: {
    research: {
      summary:
        "The options are to keep building on a framework's auth primitives, to self-host an open-source identity server, or to buy a hosted identity provider. The decision turns on whether enterprise single sign-on is on the roadmap.",
      findings: [
        {
          claim:
            "Password login is the small part. The work is everything around it: reset flows, email verification, session revocation, MFA, rate limiting and account recovery.",
          evidence:
            "Each of these is a separate feature with its own abuse cases. Together they are a product surface that needs ongoing attention, not a one-off build.",
        },
        {
          claim:
            "Enterprise customers ask for SAML or OIDC single sign-on and SCIM provisioning, and these are the expensive parts to build.",
          evidence:
            "SAML in particular has many per-customer configuration variants. Supporting it means debugging each customer's identity setup.",
        },
        {
          claim:
            "A self-hosted open-source identity server is a middle path: no per-user fees, but the team operates and upgrades a security-critical service.",
          evidence:
            "It moves the work from writing protocol code to running infrastructure. Patching, high availability and key rotation stay with the team.",
        },
        {
          claim:
            "Standards keep the choice reversible: if the application depends only on OIDC tokens and a user ID, the provider behind them can be swapped.",
          evidence:
            "OIDC is an open standard with several implementations. Lock-in sits in provider-specific rules, hooks and user-store formats, not in the token flow.",
        },
      ],
      recommendation:
        "Buy a hosted identity provider and integrate through standard OIDC only. Keep your own users table keyed by the provider's subject ID, so the application never depends on the vendor's user store.",
      stance: "favour",
    },
    risk: {
      summary:
        "Both paths carry security risk; the difference is who carries it. Home-built auth concentrates risk in code that few people on the team specialise in. Buying concentrates it in a vendor dependency and a migration.",
      findings: [
        {
          claim:
            "Home-built authentication fails quietly: weak reset tokens, missing rate limits and session-fixation bugs do not show up in normal testing.",
          evidence:
            "These are standing entries in web application security guidance because they pass functional tests and are found by attackers or audits instead.",
        },
        {
          claim: "A hosted provider becomes a single point of failure for login: if it is down, nobody can sign in.",
          evidence:
            "The mitigation is partial. Existing sessions keep working if the application validates tokens locally against cached signing keys rather than calling the provider on every request.",
        },
        {
          claim: "Migrating existing users is the main transition risk, because password hashes may not be importable.",
          evidence:
            "Providers generally accept bcrypt or similar standard hashes in bulk import. A custom or legacy scheme forces either a lazy migration on next login or a forced reset.",
        },
        {
          claim:
            "Lock-in is real where provider-specific features are used: custom rules, hosted login pages and proprietary user metadata.",
          evidence:
            "The exit path is a bulk user export plus a standards-based integration. Some providers do not export password hashes, which makes leaving harder than joining.",
        },
      ],
      recommendation:
        "Buy, but check two things before signing: that your current password hashes can be imported, and that the contract allows a full user export including hashes. Validate tokens locally so a provider outage does not log everyone out.",
      stance: "favour",
    },
    cost: {
      summary:
        "Buying is cheap at the current user count and gets expensive with scale or enterprise features. Building looks free and is not: it is a standing commitment of engineering time.",
      findings: [
        {
          claim:
            "Hosted identity pricing usually scales with monthly active users, with enterprise SSO connections priced separately.",
          evidence:
            "Illustrative shape: free or a few hundred dollars a month at small scale, rising to thousands a month with tens of thousands of users or several SSO connections. Get a quote for your expected numbers.",
        },
        {
          claim: "Building the missing pieces in-house is on the order of three to six engineer-months, before maintenance.",
          evidence:
            "Assumption: MFA and recovery about one month, SAML and OIDC single sign-on two to three, SCIM one, audit logging and admin tooling one.",
        },
        {
          claim: "Maintenance is the cost that is usually left out: roughly a fifth of an engineer, indefinitely.",
          evidence:
            "Assumption: security patches, new customer SSO configurations and support escalations average one day a week once enterprise customers are onboard.",
        },
        {
          claim: "The price cliff is predictable, so it can be planned for.",
          evidence:
            "Because cost is tied to active users and SSO connections, the month it overtakes the cost of doing it in-house can be estimated from the sales forecast.",
        },
      ],
      recommendation:
        "Buy now. Revisit when the annual bill approaches the cost of one engineer, which is the point at which self-hosting an open-source identity server starts to pay for itself.",
      stance: "favour",
    },
  },
  quickTake: {
    research: {
      summary: "Short version, without the full options analysis: buying is the usual answer at this size.",
      findings: [
        {
          claim: "Login is the small part; MFA, recovery and enterprise single sign-on are where the work is.",
          evidence: "",
        },
        { claim: "Integrating through standard OIDC keeps the provider replaceable.", evidence: "" },
      ],
      recommendation: "Lean towards buying, integrated through OIDC only.",
      stance: "favour",
    },
    risk: {
      summary: "Short version, without the full risk analysis: the risk moves from your code to a vendor.",
      findings: [
        { claim: "Home-built auth tends to fail in ways normal testing does not catch.", evidence: "" },
        { claim: "A hosted provider is a single point of failure for login and a source of lock-in.", evidence: "" },
      ],
      recommendation: "Confirm password-hash import and export terms before signing.",
      stance: "favour",
    },
    cost: {
      summary: "Short version, without a cost model: cheap now, more expensive with scale.",
      findings: [
        { claim: "Hosted identity is priced per active user, with enterprise SSO costing extra.", evidence: "" },
        { claim: "Building the same features in-house is several engineer-months plus upkeep.", evidence: "" },
      ],
      recommendation: "Buy now and get a quote for projected user numbers.",
      stance: "favour",
    },
  },
  bottomLine:
    "Yes, replace it. Buy a hosted identity provider, integrate through standard OIDC only, and keep your own users table. The build is larger than it looks once MFA, recovery and enterprise single sign-on are counted, and the risk of getting it subtly wrong sits with a team that does not specialise in it. Before signing, confirm that existing password hashes can be imported and that a full export is available under the contract.",
};

const monorepo: ScriptedBrief = {
  plan: {
    restatement:
      "Decide whether six repositories (four services, two frontends) should be merged into one, and what would have to be true for the merge to pay off.",
    tasks: [
      {
        role: "research",
        question: "What does a monorepo change in practice, and when does it help?",
        focus: ["Cross-cutting changes", "How to measure coupling between repositories", "Build tooling required"],
      },
      {
        role: "risk",
        question: "What can go wrong during the merge and afterwards?",
        focus: ["Migration and history", "CI as a shared bottleneck", "Ownership and access boundaries"],
      },
      {
        role: "cost",
        question: "What does the merge cost up front, and what does it save or cost each week afterwards?",
        focus: ["One-off migration effort", "Coordination time saved", "Tooling ownership and CI spend"],
      },
    ],
  },
  work: {
    research: {
      summary:
        "The choice is between today's six repositories, a single monorepo with shared tooling, or a partial merge. The benefit depends almost entirely on how often a change crosses a repository boundary.",
      findings: [
        {
          claim:
            "A monorepo's main gain is atomic cross-cutting change: an API and all its callers change in one commit and one review.",
          evidence:
            "In separate repositories the same change is a sequence of coordinated pull requests and version bumps, with a window in which the pieces disagree.",
        },
        {
          claim: "The gain is proportional to coupling. If most changes touch one service, separate repositories cost little.",
          evidence:
            "This can be measured rather than argued: count the pull requests in the last quarter that were linked to a pull request in another repository.",
        },
        {
          claim:
            "A monorepo does not force a single deploy: services can still build, version and release independently from one repository.",
          evidence: "Path-based build triggers and per-package pipelines are standard features of mainstream CI systems.",
        },
        {
          claim:
            "It needs build tooling that understands the dependency graph, or CI time grows with the repository rather than with the change.",
          evidence: "Without affected-only builds and caching, every commit rebuilds and retests all six projects.",
        },
      ],
      recommendation:
        "Measure cross-repository changes for the last quarter. If more than about one change in five spans repositories, merge. If it is rare, keep the repositories and share code through versioned packages instead.",
      stance: "conditional",
    },
    risk: {
      summary:
        "The merge itself is low-risk if done one project at a time. The lasting risks come afterwards: a shared CI pipeline that blocks everyone, and boundaries that blur unless they are enforced.",
      findings: [
        {
          claim: "The migration is low-risk if history is preserved and the cut is made per repository, not all at once.",
          evidence:
            "Git can import a repository into a subdirectory with its full history. Moving one project at a time keeps each step reversible.",
        },
        {
          claim: "The main ongoing risk is CI becoming the bottleneck: a slow or flaky pipeline now blocks everyone, not one team.",
          evidence:
            "With a shared main branch, one broken test or a 40-minute pipeline delays every merge across all six projects.",
        },
        {
          claim: "Ownership boundaries blur unless they are enforced: it becomes easy to import another team's internals.",
          evidence:
            "Code-owner rules and lint rules on import paths are the usual controls. Without them, coupling increases after the merge.",
        },
        {
          claim: "Access control gets coarser: anyone with repository access can read everything.",
          evidence:
            "Git hosting permissions are per repository. If a contractor should see one service only, a monorepo makes that hard.",
        },
      ],
      recommendation:
        "If you merge, set up code owners, import-boundary rules and affected-only CI before the second project moves in, not after. Migrate one service first as a trial.",
      stance: "conditional",
    },
    cost: {
      summary:
        "The merge is roughly a month of engineering up front. Whether it pays back depends on how much coordination it removes, which is the same number the research section asks for.",
      findings: [
        {
          claim: "The one-off cost is roughly three to five engineer-weeks.",
          evidence:
            "Breakdown: one to two weeks for build tooling and CI, about two days per project to move and fix paths, and a week of clean-up and documentation.",
        },
        {
          claim:
            "The recurring saving is the time spent coordinating multi-repository changes and keeping duplicated configuration in sync.",
          evidence:
            "Assumption: if one change in five spans repositories and each costs an extra hour of coordination, a team making 40 changes a week saves about 8 hours a week.",
        },
        {
          claim: "The recurring cost is build infrastructure: someone has to own the tooling, caching and CI configuration.",
          evidence: "Assumption: about half a day a week once it is stable, more in the first two months.",
        },
        {
          claim: "CI spend can go either way: caching lowers it, building everything on every commit raises it sharply.",
          evidence:
            "Compute minutes scale with what is rebuilt per commit, so the outcome depends on whether affected-only builds are in place.",
        },
      ],
      recommendation:
        "Treat it as a four-week investment that pays back within a quarter if cross-repository changes are common, and not at all if they are rare. Name an owner for the build tooling before starting.",
      stance: "conditional",
    },
  },
  quickTake: {
    research: {
      summary: "Short version, without the full analysis: it depends on how coupled the repositories are.",
      findings: [
        { claim: "A monorepo helps most when changes regularly span several repositories.", evidence: "" },
        { claim: "It needs build tooling that only rebuilds what a change affects.", evidence: "" },
      ],
      recommendation: "Count cross-repository changes before deciding.",
      stance: "conditional",
    },
    risk: {
      summary: "Short version, without the full risk analysis: the merge is safe, the aftermath needs guarding.",
      findings: [
        { claim: "A shared CI pipeline becomes a bottleneck for every team if it is slow or flaky.", evidence: "" },
        { claim: "Ownership boundaries blur unless code-owner and import rules are enforced.", evidence: "" },
      ],
      recommendation: "Put code owners and affected-only CI in place before merging more than one project.",
      stance: "conditional",
    },
    cost: {
      summary: "Short version, without a cost model: about a month up front, payback depends on coupling.",
      findings: [
        { claim: "The merge is a few engineer-weeks of one-off work.", evidence: "" },
        { claim: "It saves coordination time only if cross-repository changes are common.", evidence: "" },
      ],
      recommendation: "Name a tooling owner and estimate coordination time saved before starting.",
      stance: "conditional",
    },
  },
  bottomLine:
    "It depends on one number you can measure this week: the share of changes that span repositories. If it is above roughly one in five, merge, starting with one service as a trial and with code owners, import boundaries and affected-only CI in place before the rest follow. If it is rare, keep the repositories and share code through versioned packages; the merge would cost about a month and return little.",
};

export const SCRIPTED_BRIEFS: Record<string, ScriptedBrief> = {
  "managed-postgres": managedPostgres,
  "buy-auth": buyAuth,
  monorepo,
};
