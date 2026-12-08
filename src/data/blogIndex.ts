export interface BlogPost {
  id: string;
  title: string;
  date: string;
  tags: string[];
  excerpt: string;
  fileName: string;
  artifactId?: string;   // an entry in artifactsIndex.ts: shows an [ artifact ] chip on the post's card
}

export const blogPosts: BlogPost[] = [
  {
    id: "transformer-optimization",
    title: "Efficient Training for Deep Learning Models",
    date: "2025-11-02",
    tags: ["PyTorch", "LLMs", "Training"],
    excerpt: "Good Training Practices",
    fileName: "transformer-optimization.md"
  },
  {
    id: "moondream-technical",
    title: "DeepDive on Moondream2",
    date: "2025-12-27",
    tags: ["PyTorch", "VLMs", "Object Detection", "VQA"],
    excerpt: "Moondream technical deepdive",
    fileName: "moondream_blog.md"
  },
  {
    // DRAFT: listed while writing; it goes live on the next deploy of main
    id: "jlens-vllm",
    title: "[Draft] Reading a Model's Mind Mid-Thought: the Jacobian Lens on vLLM",
    date: "2026-12-08",
    tags: ["Interpretability", "LLMs", "vLLM"],
    excerpt: "Watching Inkling-2-Mini and Qwen3.5-9B form their answers layer by layer",
    fileName: "jlens-template.md",
    artifactId: "jlens"
  }
];
