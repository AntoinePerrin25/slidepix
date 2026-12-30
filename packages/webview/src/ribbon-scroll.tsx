import { useEffect, useRef, useState, type ReactNode, type UIEvent } from "react";

export function ribbonOverflow(scrollLeft: number, clientWidth: number, scrollWidth: number): { overflow: boolean; atEnd: boolean } {
  const overflow = scrollWidth > clientWidth + 1;
  return { overflow, atEnd: !overflow || scrollLeft + clientWidth >= scrollWidth - 2 };
}

export function RibbonScroll({ className, label, children }: { className: string; label: string; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [{ overflow, atEnd }, setState] = useState({ overflow: false, atEnd: true });
  const update = () => {
    const node = scroller.current;
    if (!node) return;
    setState(ribbonOverflow(node.scrollLeft, node.clientWidth, node.scrollWidth));
  };
  useEffect(() => {
    update();
    const node = scroller.current;
    if (!node) return;
    const observer = new ResizeObserver(update);
    observer.observe(node);
    for (const child of node.children) observer.observe(child);
    node.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      node.removeEventListener("scroll", update);
    };
  }, [children]);
  const onScroll = (_event: UIEvent<HTMLDivElement>) => update();
  return <div className={`ribbon-scroll ${className}`}>
    <div ref={scroller} className="ribbon-scroll-main" onScroll={onScroll}>{children}</div>
    {overflow && <button type="button" className="ribbon-scroll-next" disabled={atEnd} aria-label={label} title={label} onClick={() => {
      const node = scroller.current;
      if (!node) return;
      node.scrollBy({ left: Math.max(120, node.clientWidth * 0.7), behavior: "smooth" });
    }}><span className="codicon codicon-chevron-right" /></button>}
  </div>;
}
