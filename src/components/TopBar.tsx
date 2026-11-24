import React from 'react';

export type ActiveTab =
  | 'workbench'
  | 'signal-lab'
  | 'training-dataset'
  | 'api-contract'
  | 'drop-log';

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onClassify: () => void;
  isClassifying: boolean;
}

const NAV_ITEMS: { id: ActiveTab; label: string }[] = [
  { id: 'workbench', label: 'Workbench' },
  { id: 'signal-lab', label: 'Signal Lab' },
  { id: 'training-dataset', label: 'Training Dataset' },
  { id: 'api-contract', label: 'API Contract' },
  { id: 'drop-log', label: 'Drop Log' },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onSelectTab,
  onClassify,
  isClassifying,
}) => {
  return (
    <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-8">
      <a
        href="#workbench"
        onClick={(e) => {
          e.preventDefault();
          onSelectTab('workbench');
        }}
        className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 rounded"
      >
        Tiltie
      </a>

      <nav
        aria-label="Primary Navigation"
        className="flex items-center gap-6 overflow-x-auto"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative py-4 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                isActive
                  ? 'text-slate-900'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {item.label}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-0.5 bg-emerald-600"
                />
              )}
            </button>
          );
        })}
      </nav>

      <div className="shrink-0">
        <button
          type="button"
          onClick={onClassify}
          disabled={isClassifying}
          className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
        >
          {isClassifying ? 'Classifying...' : 'Classify Drop'}
        </button>
      </div>
    </header>
  );
};
