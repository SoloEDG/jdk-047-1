interface Props {
  grid: Uint8Array;
  size: number;
  highlightCell?: number;
}

/** 见证演化的单代缩略网格：隐藏链补全出的完整图案 */
export function MiniGrid({ grid, size, highlightCell }: Props) {
  return <div className="mini-grid" role="img" aria-label="见证演化缩略网格"
    style={{ gridTemplateColumns: `repeat(${size}, 1fr)` }}>
    {Array.from(grid, (value, index) => <span key={index}
      className={`mini-cell ${value ? 'on' : ''} ${index === highlightCell ? 'target' : ''}`} />)}
  </div>;
}
