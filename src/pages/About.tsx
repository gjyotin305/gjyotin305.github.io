import { Link } from "react-router-dom";
import TerminalWindow from "@/components/TerminalWindow";
import TerminalPrompt from "@/components/TerminalPrompt";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

const VISIBLE_JOBS = 2;   // the Work Experience box is as tall as this many entries; the rest scroll

// newest first; the first entry starts expanded
const experience = [
  {
    title: "Researcher",
    company: "Domyn",
    dates: "May 2026 - Present",
    description: "Researching knowledge graphs and information retrieval.",
  },
  {
    title: "Research Intern",
    company: "Sony Research India",
    dates: "May 2025 - November 2025",
    description: "can small open source LLMs beat the frontier models on plot writing. 🥸 (hint: RL beats GPT and Claude)",
  },
  {
    title: "Research Intern",
    company: "AIISC",
    dates: "Jun 2024 - August 2025",
    description: "Made a MoE external adapter based knowledge editing mechanism for LLMs, works best on long sequences.",
  },
  {
    title: "Voice AI Intern",
    company: "Chat360",
    dates: "Feb 2024 - Jul 2024",
    description: "Worked on voice infrastructure, intent and entity detection, NLU engine, and LLM analytics dashboard.",
  },
];

const About = () => {
  const [open, setOpen] = useState<Set<number>>(() => new Set([0]));
  const toggle = (i: number) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  // size the box to the first VISIBLE_JOBS entries as they are now (expanded or not, at this width)
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxHeight, setBoxHeight] = useState<number>();
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const measure = () => {
      const items = box.children as HTMLCollectionOf<HTMLElement>;
      if (items.length <= VISIBLE_JOBS) return setBoxHeight(undefined);
      const style = getComputedStyle(box);
      const padBottom = parseFloat(style.paddingBottom) + parseFloat(style.borderBottomWidth);
      const last = items[VISIBLE_JOBS - 1];
      setBoxHeight(last.offsetTop + last.offsetHeight + padBottom);
    };
    measure();
    const ro = new ResizeObserver(measure);
    Array.from(box.children).forEach((c) => ro.observe(c));
    return () => ro.disconnect();
  }, [open]);

  return (
    <div className="min-h-screen relative">
      <div className="scan-line"></div>
      
      <div className="relative z-10 container mx-auto px-4 py-12 max-w-4xl">
        <Link to="/" className="inline-flex items-center gap-2 text-accent hover:text-primary transition-colors mb-8">
          <ArrowLeft className="w-4 h-4" />
          <span>back to home</span>
        </Link>

        <TerminalWindow title="~/about.md">
          <div className="space-y-6">
            <div>
              <TerminalPrompt command="cat bio.txt" />
              <div className="ml-6 mt-4 space-y-4">
                <h1 className="text-3xl font-bold text-accent terminal-glow mb-4">About Me</h1>
                
                <p className="text-foreground/90 leading-relaxed">
                 Hey, I’m Jyotin. I mess around with machine learning and NLP, fiddle with deep learning optimization, and train large models in GPU poor envs. 
                 Basically, I train models and see what happens.
                </p>

                <p className="text-foreground/90 leading-relaxed">
                  I am currently a Researcher at Domyn, working on knowledge graphs and information retrieval.
                </p>
              </div>
            </div>

            <div className="border-t-2 border-primary/30 pt-6">
              <TerminalPrompt command="ls expertise/" />
              <div className="ml-6 mt-4 space-y-2">
                <h2 className="text-xl font-bold text-accent mb-3">Research Areas</h2>
                <ul className="space-y-2 text-foreground/80">
                  <li className="flex items-start gap-2">
                    <span className="text-primary">▸</span>
                    <span>Natural Language Processing</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-primary">▸</span>
                    <span>Distributed Training & Inference</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-primary">▸</span>
                    <span>Model Editing</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-primary">▸</span>
                    <span>Knowledge Graphs</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-primary">▸</span>
                    <span>Information Retrieval</span>
                  </li>
                </ul>
              </div>
            </div>

            <div className="border-t-2 border-primary/30 pt-6">
              <TerminalPrompt command="cat work_experience.txt" />
              <div className="ml-6 mt-4 space-y-4">
                <h2 className="text-xl font-bold text-accent mb-3">Work Experience</h2>
                <div
                  ref={boxRef}
                  style={{ height: boxHeight }}
                  className="relative overflow-y-auto snap-y snap-proximity pr-2 space-y-2 border border-primary/20 rounded p-2"
                >
                  {experience.map((job, i) => {
                    const isOpen = open.has(i);
                    return (
                      <div key={`${job.company}-${job.dates}`} className="snap-start border-b border-primary/10 last:border-b-0">
                        <button
                          type="button"
                          onClick={() => toggle(i)}
                          aria-expanded={isOpen}
                          className="w-full flex items-start gap-2 text-left py-2 hover:bg-primary/5 rounded transition-colors"
                        >
                          <ChevronRight
                            className={`w-4 h-4 mt-1.5 shrink-0 text-primary transition-transform ${isOpen ? "rotate-90" : ""}`}
                          />
                          <div className="flex-1 min-w-0">
                            <h3 className="text-lg font-semibold text-primary">{job.title}</h3>
                            <p className="text-muted-foreground">
                              {job.company} <span className="text-sm">· {job.dates}</span>
                            </p>
                          </div>
                        </button>
                        {isOpen && job.description && <p className="text-foreground/80 ml-6 pb-3">{job.description}</p>}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="border-t-2 border-primary/30 pt-6">
              <TerminalPrompt command="cat education.txt" />
              <div className="ml-6 mt-4 space-y-4">
                <h2 className="text-xl font-bold text-accent mb-3">Education</h2>
                <div className="space-y-4">
                  <div>
                    <h3 className="text-lg font-semibold text-primary">B.Tech in AI and Data Science</h3>
                    <p className="text-muted-foreground">IIT Jodhpur</p>
                  </div>
                </div>
              </div>
            </div>

            <div className="border-t-2 border-primary/30 pt-6">
              <TerminalPrompt command="python skills.py --list" />
              <div className="ml-6 mt-4">
                <h2 className="text-xl font-bold text-accent mb-3">Technical Skills</h2>
                <div className="grid md:grid-cols-2 gap-4">
                  <div>
                    <h3 className="text-primary font-semibold mb-2">Languages</h3>
                    <p className="text-foreground/80">Python, C++, Golang</p>
                  </div>
                  <div>
                    <h3 className="text-primary font-semibold mb-2">Frameworks</h3>
                    <p className="text-foreground/80">PyTorch, PyTorch-Lightning, HuggingFace TRL, Django, FastAPI, Gin</p>
                  </div>
                  <div>
                    <h3 className="text-primary font-semibold mb-2">Tools</h3>
                    <p className="text-foreground/80">Docker, Ray, Weights & Biases</p>
                  </div>
                  <div>
                    <h3 className="text-primary font-semibold mb-2">Cloud</h3>
                    <p className="text-foreground/80">AWS, GCP, Azure ML, Modal</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </TerminalWindow>
      </div>
    </div>
  );
};

export default About;
