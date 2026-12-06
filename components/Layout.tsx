import React from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { LayoutDashboard, UploadCloud, ListChecks, Settings as SettingsIcon, GraduationCap } from 'lucide-react';

const NAV_ITEMS = [
  { to: '/', label: '仪表盘', icon: LayoutDashboard, end: true },
  { to: '/upload', label: '导入作业', icon: UploadCloud, end: false },
  { to: '/rubric', label: '评分标准', icon: ListChecks, end: false },
  { to: '/results', label: '批改结果', icon: GraduationCap, end: false },
  { to: '/settings', label: '系统设置', icon: SettingsIcon, end: false },
];

const Layout: React.FC = () => {
  return (
    <div className="flex h-screen bg-fluent-bg text-fluent-text overflow-hidden">
      {/* 侧边栏 */}
      <aside className="w-56 shrink-0 bg-fluent-surface border-r border-fluent-border flex flex-col">
        <div className="h-16 flex items-center gap-2.5 px-5 border-b border-fluent-border">
          <div className="w-8 h-8 rounded-md bg-fluent-primary flex items-center justify-center text-white font-bold text-sm shrink-0">
            A
          </div>
          <div className="min-w-0">
            <h1 className="font-semibold text-[15px] leading-tight truncate">AutoGrade Pro</h1>
            <p className="text-[11px] text-gray-500 leading-tight">智能作业批改助手</p>
          </div>
        </div>

        <nav className="flex-1 py-3 px-2.5 space-y-0.5 overflow-y-auto">
          {NAV_ITEMS.map(item => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3 py-2.5 rounded-md text-sm transition-colors ${
                    isActive
                      ? 'bg-fluent-primary/10 text-fluent-primary font-medium'
                      : 'text-gray-600 hover:bg-gray-100'
                  }`
                }
              >
                <Icon size={17} className="shrink-0" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="p-3 border-t border-fluent-border">
          <p className="text-[11px] text-gray-400 leading-relaxed">
            v2.0 · 支持国产大模型
            <br />
            评分结果仅作辅助参考
          </p>
        </div>
      </aside>

      {/* 主内容区 */}
      <main className="flex-1 overflow-y-auto">
        <div className="h-full">
          <Outlet />
        </div>
      </main>
    </div>
  );
};

export default Layout;
