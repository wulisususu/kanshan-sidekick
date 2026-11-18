import {useState, type ImgHTMLAttributes, type ReactNode} from 'react';

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'onError'> & {
  src: string;
  /** 加载失败时渲染的内容；不给则什么都不渲染。绝不留浏览器碎图。 */
  fallback?: ReactNode;
};

/**
 * 带缺图兜底的 <img>。失败状态按 src 记录：换了 src 会重新尝试，
 * 不会把上一张图的失败带到下一张。
 */
export function SafeImg({src, fallback = null, ...rest}: Props) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (failedSrc === src) return <>{fallback}</>;
  return <img src={src} {...rest} onError={() => setFailedSrc(src)} />;
}

/** 缩略图（选择卡、章节卡）缺图时的素色画卷底，文字层照常叠在上面 */
export function ThumbFallback() {
  return <span className="thumb-fallback" data-testid="thumb-fallback" aria-hidden />;
}
