import { useEffect, useState } from "react";
import { cjk } from "@streamdown/cjk";
import { code } from "@streamdown/code";
import { math } from "@streamdown/math";
import { mermaid } from "@streamdown/mermaid";
import { Streamdown } from "streamdown";

import "streamdown/styles.css";

const plugins = { cjk, code, math, mermaid };

export default function App() {
  const [content, setContent] = useState("");

  useEffect(() => {
    fetch("/api/readme")
      .then((response) => {
        if (!response.ok) {
          throw new Error("Unable to load README");
        }
        return response.json();
      })
      .then((data: { content: string }) => setContent(data.content))
      .catch((error: unknown) => {
        setContent(
          error instanceof Error ? `# IntelliReview\n\n${error.message}` : "Unable to load README"
        );
      });
  }, []);

  return (
    <main className="page">
      {content ? (
        <article className="readme">
          <Streamdown
            mode="static"
            plugins={plugins}
            linkSafety={{ enabled: false }}
          >
            {content}
          </Streamdown>
        </article>
      ) : (
        <p>Loading IntelliReview...</p>
      )}
    </main>
  );
}
