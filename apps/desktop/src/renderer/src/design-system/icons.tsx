/** 线性图标（stroke），装饰性，aria-hidden。 */
import type { SVGProps } from 'react';

const base = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

export const IconClose = (p: SVGProps<SVGSVGElement>) => (<svg {...base} {...p}><path d="M6 6l12 12M18 6L6 18" /></svg>);
export const IconBack = (p: SVGProps<SVGSVGElement>) => (<svg {...base} {...p}><path d="M15 6l-6 6 6 6" /></svg>);
export const IconChevron = (p: SVGProps<SVGSVGElement>) => (<svg {...base} {...p}><path d="M9 6l6 6-6 6" /></svg>);
export const IconExternal = (p: SVGProps<SVGSVGElement>) => (<svg {...base} {...p}><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>);
export const IconCheck = (p: SVGProps<SVGSVGElement>) => (<svg {...base} {...p}><path d="M5 12l5 5 9-10" /></svg>);
export const IconChat = (p: SVGProps<SVGSVGElement>) => (<svg {...base} width={18} height={18} strokeWidth={1.8} {...p}><path d="M4 5h16v11H9l-5 4z" /></svg>);
export const IconScale = (p: SVGProps<SVGSVGElement>) => (<svg {...base} width={18} height={18} strokeWidth={1.8} {...p}><path d="M12 3v18M5 8h14M7 8l-3 7h6zM17 8l-3 7h6z" /></svg>);
export const IconNews = (p: SVGProps<SVGSVGElement>) => (<svg {...base} width={18} height={18} strokeWidth={1.8} {...p}><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 9h8M8 13h8M8 17h5" /></svg>);
export const IconBall = (p: SVGProps<SVGSVGElement>) => (<svg {...base} width={18} height={18} strokeWidth={1.8} {...p}><circle cx="12" cy="12" r="8" /><path d="M12 4c2.5 2.5 2.5 13.5 0 16M4 12h16" /></svg>);
/** 浮空小岛：「谢邀·入戏」入口。 */
export const IconIsland = (p: SVGProps<SVGSVGElement>) => (<svg {...base} width={20} height={20} strokeWidth={1.7} {...p}><path d="M3 13c3-1.6 15-1.6 18 0-1.5 3.6-5 6-9 6s-7.5-2.4-9-6z" /><path d="M9 12.4V8l3-3 3 3v4.4" /><path d="M12 19v2" /></svg>);
export const IconBookmark = (p: SVGProps<SVGSVGElement>) => (<svg {...base} width={18} height={18} strokeWidth={1.8} {...p}><path d="M6 4h12v16l-6-4-6 4z" /></svg>);
export const IconStar = (p: SVGProps<SVGSVGElement>) => (<svg {...base} width={18} height={18} strokeWidth={1.8} {...p}><path d="M12 4l2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 16.4l-4.8 2.5.9-5.4-3.9-3.8 5.4-.8z" /></svg>);
export const IconGear = (p: SVGProps<SVGSVGElement>) => (<svg {...base} width={18} height={18} strokeWidth={1.8} {...p}><circle cx="12" cy="12" r="3" /><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" /></svg>);
export const IconImage = (p: SVGProps<SVGSVGElement>) => (<svg {...base} width={22} height={22} strokeWidth={1.6} {...p}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 15l5-4 4 3 3-2 6 4" /></svg>);
