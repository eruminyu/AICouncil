import { useMemo } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

marked.setOptions({
  gfm: true,
  breaks: true,
});

interface MarkdownViewProps {
  content: string;
  streaming?: boolean;
}

export function MarkdownView({ content, streaming }: MarkdownViewProps) {
  const html = useMemo(() => {
    if (!content) return '';
    const rendered = marked.parse(content) as string;
    return DOMPurify.sanitize(rendered);
  }, [content]);

  if (!content && streaming) {
    return <div className="muted-italic">응답을 기다리는 중...</div>;
  }

  return (
    <div className="md-prose">
      <div dangerouslySetInnerHTML={{ __html: html }} />
      {streaming && <span className="stream-cursor" />}
    </div>
  );
}
