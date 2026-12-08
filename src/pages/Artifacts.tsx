import { Link } from "react-router-dom";
import TerminalWindow from "@/components/TerminalWindow";
import TerminalPrompt from "@/components/TerminalPrompt";
import { artifacts } from "@/data/artifactsIndex";
import { ArrowLeft, Calendar, Tag, Radio } from "lucide-react";
import { useMemo } from "react";

const Artifacts = () => {
  const sorted = useMemo(
    () => [...artifacts].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
    []
  );

  return (
    <div className="min-h-screen relative bg-background">
      <div
        className="fixed inset-0 opacity-[0.03] pointer-events-none"
        style={{
          backgroundImage: `radial-gradient(circle at 1px 1px, hsl(var(--foreground)) 1px, transparent 0)`,
          backgroundSize: "24px 24px",
        }}
      />

      <div className="relative z-10 container mx-auto px-4 py-12 max-w-6xl">
        <Link to="/" className="inline-flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors mb-8">
          <ArrowLeft className="w-4 h-4" />
          <span>back to home</span>
        </Link>

        <TerminalWindow title="~/artifacts/">
          <div className="space-y-8">
            <div>
              <TerminalPrompt command="ls artifacts/" />
              <h1 className="text-3xl font-bold text-foreground mt-4 mb-2">Artifacts</h1>
              <p className="text-muted-foreground">Standalone tools, demos and interactive pages</p>
            </div>

            <div className="space-y-10">
              {sorted.map((a) => (
                // a plain link, not a router Link: the artifact is its own page outside the React app
                <a key={a.id} href={a.path} className="block">
                  <div className="group border-2 border-primary/30 rounded p-4 bg-card/50 backdrop-blur-sm hover:border-primary/60 hover:bg-primary/5 transition-all duration-200">
                    <h3 className="text-xl font-bold text-accent terminal-glow mb-2 group-hover:text-primary transition-colors">
                      {a.title}
                    </h3>

                    <div className="flex items-center gap-4 text-sm text-muted-foreground mb-3">
                      <div className="flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        <span>{new Date(a.date).toLocaleDateString()}</span>
                      </div>
                      {a.live && (
                        <div className="flex items-center gap-1" title="Talks to a live model server; a cold one may take a few minutes to wake">
                          <Radio className="w-3 h-3" />
                          <span>live</span>
                        </div>
                      )}
                    </div>

                    <p className="text-foreground/80 mb-3 line-clamp-2">{a.excerpt}</p>

                    <div className="flex items-center gap-2 flex-wrap">
                      <Tag className="w-3 h-3 text-muted-foreground" />
                      {a.tags.map((tag) => (
                        <span key={tag} className="text-xs px-2 py-1 rounded bg-primary/10 text-primary border border-primary/30">
                          {tag}
                        </span>
                      ))}
                    </div>

                    <div className="mt-4 text-sm text-accent group-hover:text-primary transition-colors">open →</div>
                  </div>
                </a>
              ))}
            </div>
          </div>
        </TerminalWindow>
      </div>
    </div>
  );
};

export default Artifacts;
