import { RailIconFrame } from './RailIconFrame';
import { findChartToolPlugin, type ChartToolId } from '../registry';

export function DrawingToolIcon({
  name,
  size = 18,
  className,
}: {
  name: ChartToolId;
  size?: number;
  className?: string;
}) {
  const icon = findChartToolPlugin(name)!.icon;
  return <RailIconFrame name={name} size={size} className={className} spec={icon} />;
}
