import { Link } from "react-router-dom";
import { BlogPost } from "@/data/blogIndex";
import { artifacts } from "@/data/artifactsIndex";
import { Boxes, Calendar, Tag } from "lucide-react";

interface BlogCardProps {
  post: BlogPost;
}

// The whole card opens the post (the title link stretches over it); the artifact chip sits above that link and
// opens the artifact instead, so the two links are never nested.
const BlogCard = ({ post }: BlogCardProps) => {
  const artifact = post.artifactId ? artifacts.find((a) => a.id === post.artifactId) : undefined;

  return (
    <div className="group relative border-2 border-primary/30 rounded p-4 bg-card/50 backdrop-blur-sm hover:border-primary/60 hover:bg-primary/5 transition-all duration-200">
      <div className="flex items-start justify-between gap-3 mb-2">
        <h3 className="text-xl font-bold text-accent terminal-glow group-hover:text-primary transition-colors">
          <Link to={`/blog/${post.id}`} className="after:absolute after:inset-0">
            {post.title}
          </Link>
        </h3>
        {artifact && (
          // a plain link: the artifact is its own page outside the React app
          <a
            href={artifact.path}
            title={`Open the artifact: ${artifact.title}`}
            className="relative z-10 shrink-0 inline-flex items-center gap-1 text-xs px-2 py-1 rounded border border-accent/50 text-accent hover:border-accent hover:bg-accent/10 transition-colors"
          >
            <Boxes className="w-3 h-3" />
            <span>artifact</span>
          </a>
        )}
      </div>

      <div className="flex items-center gap-4 text-sm text-muted-foreground mb-3">
        <div className="flex items-center gap-1">
          <Calendar className="w-3 h-3" />
          <span>{new Date(post.date).toLocaleDateString()}</span>
        </div>
      </div>

      <p className="text-foreground/80 mb-3 line-clamp-2">
        {post.excerpt}
      </p>

      <div className="flex items-center gap-2 flex-wrap">
        <Tag className="w-3 h-3 text-muted-foreground" />
        {post.tags.map(tag => (
          <span key={tag} className="text-xs px-2 py-1 rounded bg-primary/10 text-primary border border-primary/30">
            {tag}
          </span>
        ))}
      </div>

      <div className="mt-4 text-sm text-accent group-hover:text-primary transition-colors">
        read more →
      </div>
    </div>
  );
};

export default BlogCard;
