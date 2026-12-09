// 카드 하나의 그래프. 막대·점·조각을 누르면 그 값의 원본 위치를 onPick으로 넘긴다.
import * as echarts from 'echarts'
import { useEffect, useRef } from 'react'
import type { ChartSpec } from '../../shared/charts'
import type { SourceRef } from '../../shared/sources'
import { COLORS, sourcesAt, toEChartsOption, type Palette } from './to-echarts'

export function ChartView({ spec, height = 220, onPick, palette = COLORS }: { spec: ChartSpec; height?: number; onPick?: (sources: SourceRef[]) => void; palette?: Palette }) {
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!el.current) return
    const chart = echarts.init(el.current, undefined, { renderer: 'svg' })
    chart.setOption(toEChartsOption(spec, palette))
    chart.on('click', (p) => onPick?.(sourcesAt(spec, (p.data as { ref?: never } | undefined)?.ref)))
    const resize = new ResizeObserver(() => chart.resize())
    resize.observe(el.current)
    return () => {
      resize.disconnect()
      chart.dispose()
    }
  }, [spec, onPick, palette])
  return <div ref={el} style={{ width: '100%', height }} role="img" aria-label={spec.title} />
}
