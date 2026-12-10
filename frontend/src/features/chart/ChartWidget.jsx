// The chart, as a widget of the terminal: the drawing rail on its left, and
// the charts.
//
// The rail used to be a column of the desk, against the window's left edge.
// Now that the chart can be moved along the row, it moves with it: the rail is
// the chart's tools and belongs against the chart wherever it is. The ticket
// was here too, on the charts' right edge, and is a widget of its own now, see
// features/ticket/TicketWidget.jsx.
//
// The rail can be put away from the chart's tab, for the room: a chart only
// looked at has no use for it. How the charts are arranged is in the tab too,
// beside them: it is about the window of charts, not a drawing tool.

// The charts fed from the market store, see live.jsx.
import { LiveChartGrid } from '../market/live.jsx'
import ChartTheme from './ChartTheme.jsx'
import LayoutPicker from './LayoutPicker.jsx'
import IconButton from '../../shared/ui/IconButton.jsx'
import { Icon } from '../../shared/ui/Icons.jsx'
import DrawTools from './DrawTools.jsx'
import WidgetFrame from '../../shared/ui/WidgetFrame.jsx'

export default function ChartWidget({
  frame, drawProps, themeProps, layoutProps, panels, chartProps,
}) {
  const { rail, setRail } = panels
  const tipFor = frame.tipFor
  // The rail's switch sits beside the chart's name at the left end of the
  // tab, the side it opens; the arrangement and the theme at the right end,
  // last before full screen.
  const actions = (
    <>
    <IconButton
      className="wf-btn"
      toggle
      on={rail}
      onClick={() => setRail(!rail)}
      label="Drawing tools"
      tip={rail ? 'Hide drawing tools' : 'Show drawing tools'}
      tipFor={tipFor}
      icon={<Icon id="sideLeft" size={14} />}
    />
    <div className="chart-tab-btns">
      <LayoutPicker {...layoutProps} btnClass="icon-btn wf-btn" tipFor={tipFor} />
      <ChartTheme {...themeProps} tipFor={tipFor} />
    </div>
    </>
  )
  return (
    <WidgetFrame {...frame} className="wf-chart" actions={actions}>
      <div className="chart-row">
        {rail && <DrawTools {...drawProps} />}
        <div className="stack">
          <LiveChartGrid {...chartProps} />
        </div>
      </div>
    </WidgetFrame>
  )
}
