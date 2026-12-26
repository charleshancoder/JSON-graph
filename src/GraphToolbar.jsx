import React from "react";

function ExpandAllIcon() {
  return (
    <svg
      className="json-graph-toolbar-icon"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4.5 6.25 8 2.75l3.5 3.5" />
      <path d="M4.5 9.75 8 13.25l3.5-3.5" />
    </svg>
  );
}

function CollapseAllIcon() {
  return (
    <svg
      className="json-graph-toolbar-icon"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4.5 2.75 8 6.25l3.5-3.5" />
      <path d="M4.5 13.25 8 9.75l3.5 3.5" />
    </svg>
  );
}

function FullscreenIcon() {
  return (
    <svg
      className="json-graph-toolbar-icon"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2.5 6V2.5H6" />
      <path d="M10 2.5h3.5V6" />
      <path d="M13.5 10v3.5H10" />
      <path d="M6 13.5H2.5V10" />
    </svg>
  );
}

function ExitFullscreenIcon() {
  return (
    <svg
      className="json-graph-toolbar-icon"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 2.5V6H2.5" />
      <path d="M10 2.5V6h3.5" />
      <path d="M10 13.5V10h3.5" />
      <path d="M6 13.5V10H2.5" />
    </svg>
  );
}

export default function GraphToolbar({
  nodeCount,
  graphMode,
  onChangeGraphMode,
  hasExpandableArrays,
  allArraysExpanded,
  onToggleAll,
  isFullscreen,
  onToggleFullscreen,
  fullscreenButtonRef,
}) {
  return (
    <div className="json-graph-floating-bar" role="toolbar" aria-label="Graph controls">
      <span className="json-graph-node-count">
        {nodeCount} {nodeCount === 1 ? "node" : "nodes"}
      </span>
      <span className="json-graph-toolbar-sep" aria-hidden="true" />
      <div className="json-graph-mode-toggle" role="group" aria-label="Graph dimension">
        <button
          className="json-graph-mode-button"
          type="button"
          aria-pressed={graphMode === "2d"}
          onClick={() => onChangeGraphMode("2d")}
          title="Switch to 2D flat graph"
        >
          2D
        </button>
        <button
          className="json-graph-mode-button"
          type="button"
          aria-pressed={graphMode === "3d"}
          onClick={() => onChangeGraphMode("3d")}
          title="Switch to 3D interactive graph"
        >
          3D
        </button>
      </div>
      <span className="json-graph-toolbar-sep" aria-hidden="true" />
      <button
        className="json-graph-toolbar-button"
        type="button"
        disabled={!hasExpandableArrays}
        aria-pressed={allArraysExpanded}
        aria-label={allArraysExpanded ? "Collapse all arrays" : "Expand all arrays"}
        title={allArraysExpanded ? "Collapse all arrays" : "Expand all arrays"}
        onClick={onToggleAll}
      >
        {allArraysExpanded ? <CollapseAllIcon /> : <ExpandAllIcon />}
      </button>
      <button
        ref={fullscreenButtonRef}
        className="json-graph-fullscreen-button"
        type="button"
        aria-pressed={isFullscreen}
        aria-label={isFullscreen ? "Exit full screen graph" : "Show graph full screen"}
        title={isFullscreen ? "Exit full screen (Esc)" : "Full screen"}
        onClick={onToggleFullscreen}
      >
        {isFullscreen ? <ExitFullscreenIcon /> : <FullscreenIcon />}
      </button>
    </div>
  );
}
