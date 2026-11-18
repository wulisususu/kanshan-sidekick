/**
 * D7：pet 素材缺失时的中性占位角色。
 *
 * 知乎刘看山是受版权保护的 IP 素材，不入库。但缺素材不等于缺角色——
 * 舞台、沙盘、路线三处在 GIF 全缺时都必须看得见一个"人"，不能只剩脚下阴影。
 *
 * 占位刻意做成简化的旅行者剪影（头 + 身 + 行囊），不模仿刘看山的造型与配色，
 * 并带可见徽标与正式素材区分。正式 GIF 到位后自动让位，无需改代码。
 */
type Props = {
  /** 可见徽标文案；传 null 时不显示（用于空间极小的场合） */
  label?: string | null;
  className?: string;
};

export function PetPlaceholder({label = '临时占位', className}: Props) {
  return (
    <span
      className={`pet-placeholder${className ? ` ${className}` : ''}`}
      data-testid="pet-placeholder"
      data-pet-placeholder="true"
      role="img"
      aria-label="旅行者（临时占位角色，非正式素材）"
      title="临时占位角色"
    >
      <span className="pet-ph-body" data-part="body" aria-hidden />
      <span className="pet-ph-pack" data-part="pack" aria-hidden />
      {label ? <span className="pet-ph-label">{label}</span> : null}
    </span>
  );
}
