import { HowItWorks } from "@/components/HowItWorks";
import { Footer, TopBar } from "@/components/Shell";
import { Workspace } from "@/components/Workspace";

export default function Page() {
  return (
    <div id="top">
      <TopBar />
      <main className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="py-8 sm:py-10">
          <h1 className="text-2xl font-medium tracking-tight sm:text-3xl">One agent plans, three work in parallel, one judges</h1>
          <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-dim">
            A LangGraph pipeline that writes a decision brief, and shows what it does when an agent fails: retry, fall back, or have the judge reject the result.
          </p>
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
