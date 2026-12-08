// Standalone pages served as-is from public/artifacts/<id>/index.html. To add one, drop its folder there and add an
// entry here; it opens as its own full page (outside the React app), so it keeps its own styles and scripts.
export interface Artifact {
  id: string;
  title: string;
  date: string;
  tags: string[];
  excerpt: string;
  path: string;        // served path of the page
  live?: boolean;      // talks to a live backend (may need a wake-up)
}

export const artifacts: Artifact[] = [
  {
    id: "jlens",
    title: "JLENS Console",
    date: "2026-12-08",
    tags: ["Interpretability", "vLLM", "Inkling-2-Mini", "Qwen3.5-9B"],
    excerpt: "Chat with a model and watch its Jacobian lens: what every layer predicts for every token, live.",
    path: "/artifacts/jlens/index.html",
    live: true,
  },
];
