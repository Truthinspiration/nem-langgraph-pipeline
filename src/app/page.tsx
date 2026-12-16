import { HowItWorks } from "@/components/HowItWorks";
import { Footer, TopBar } from "@/components/Shell";
import { Workspace } from "@/components/Workspace";

const IN_SHORT = [
  { title: "The problem", text: "AI services fail: they time out, return nonsense or give thin answers. If one step breaks, the whole job should not." },
  { title: "What this does", text: "When a specialist fails, it tries again, then gives a shorter answer marked as weaker. The judge can accept the work, send it back once, or reject it." },
  { title: "What is real here", text: "The teamwork, retries and judging run for real. The written advice was prepared in advance, so this demo does not call a live AI model." },
];

export default function Page() {
  return (
    <div id="top">
      <TopBar />
      <main className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="py-8 sm:py-10">
          <h1 className="text-2xl font-medium tracking-tight sm:text-3xl">A team of AI agents that checks its own work</h1>
          <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-dim">
            Pick a business decision. One agent splits it into tasks, three specialists work at the same time, and a judge decides if the result is good enough. Then break one of them on purpose and watch the team cope.
          </p>
          <dl className="mt-6 grid gap-3 md:grid-cols-3">
            {IN_SHORT.map((item) => (
              <div key={item.title} className="panel p-4">
                <dt className="text-sm font-medium">{item.title}</dt>
                <dd className="mt-1.5 text-sm leading-relaxed text-bone/80">{item.text}</dd>
              </div>
            ))}
          </dl>
        </div>
        <Workspace />
        <div className="mt-16">
          <HowItWorks />
        </div>
      </main>
      <Footer />
    </div>
  );
}
