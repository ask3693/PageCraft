export type AppTab = 'studio' | 'pages' | 'export';

interface TopBarProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  capturedPageCount: number;
  totalApiCount: number;
  onPrimaryAction: () => void;
  primaryActionLabel: string;
  primaryActionDisabled?: boolean;
}

export function TopBar({
  activeTab,
  onTabChange,
  capturedPageCount,
  totalApiCount,
  onPrimaryAction,
  primaryActionLabel,
  primaryActionDisabled,
}: TopBarProps) {
  const navItems: Array<{ id: AppTab; label: string }> = [
    { id: 'studio', label: 'Capture Studio' },
    {
      id: 'pages',
      label: capturedPageCount > 0 ? `Captured Pages (${capturedPageCount})` : 'Captured Pages',
    },
    {
      id: 'export',
      label: totalApiCount > 0 ? `Export Suite (${totalApiCount})` : 'Export Suite',
    },
  ];

  return (
    <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-8 shrink-0">
      {/* Zone 1: Single text element wordmark */}
      <button
        type="button"
        onClick={() => onTabChange('studio')}
        className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
      >
        NetCraft
      </button>

      {/* Zone 2: Clean single-line text nav links */}
      <nav className="flex items-center gap-6 h-full" aria-label="Primary Navigation">
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              className={`h-full flex items-center text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                isActive
                  ? 'border-blue-600 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Single primary action button */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onPrimaryAction}
          disabled={primaryActionDisabled}
          className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          {primaryActionLabel}
        </button>
      </div>
    </header>
  );
}
