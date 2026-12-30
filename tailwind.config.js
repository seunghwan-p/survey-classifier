/** @type {import('tailwindcss').Config} */
// 정적 빌드: 저장소 루트에서 standalone Tailwind CLI v3.4.x 로 실행
//   tailwindcss -c tailwind.config.js -i tailwind.input.css -o tailwind.css --minify
// index.html 또는 js/*.js 를 수정한 뒤에는 위 명령으로 tailwind.css 를 다시 빌드해 함께 커밋한다.
module.exports = {
  content: ['./index.html', './js/**/*.js'],
  // index.html 안에서 변수·삼항식으로 조합되어 쓰이는 클래스.
  // 소스에 리터럴로 존재하지만, 향후 조합 방식이 바뀌어도 빠지지 않도록 safelist 로 고정한다.
  safelist: [
    // 토스트 (showToast: colors[type])
    'bg-slate-900', 'bg-emerald-600', 'bg-amber-600', 'bg-rose-600', 'text-white',
    // 모델 배지 (getModelBadgeInfo: info.cls)
    'bg-sky-50', 'text-sky-700', 'border-sky-200',
    'bg-emerald-50', 'text-emerald-700', 'border-emerald-200',
    'bg-violet-50', 'text-violet-700', 'border-violet-200',
    'bg-indigo-50', 'text-indigo-700', 'border-indigo-200',
    'bg-slate-100', 'text-slate-600', 'border-slate-200',
    // 커스텀 드롭다운 옵션 dot / badgeClass
    'bg-slate-400', 'bg-emerald-500', 'bg-amber-500', 'bg-rose-500', 'bg-violet-500', 'bg-brand-500',
    'bg-rose-50', 'text-rose-700', 'bg-amber-50', 'text-amber-700',
    // 문항 유형 배지 (typeBadgeColor)
    'bg-brand-50', 'text-brand-700', 'border-brand-200/70',
    'border-violet-200/70', 'border-sky-200/70', 'border-amber-200/70',
    // 재판독 버튼 (rereadCls)
    'text-slate-400', 'cursor-not-allowed', 'bg-white', 'text-brand-700', 'border-brand-200', 'hover:bg-brand-50',
    // 필터/탭 칩 active·idle (activeChip / idleChip / viewToggleCls)
    'text-slate-900', 'hover:bg-slate-50', 'shadow-sm', 'hover:bg-slate-200', 'bg-brand-600',
    // 잔액 칩 톤 (applyClaudeBalanceChipStyle / applyTypesafeBalanceChipStyle)
    'text-slate-700', 'bg-slate-50', 'hover:bg-slate-100',
    'border-rose-200', 'hover:bg-rose-100',
    'text-amber-800', 'border-amber-200', 'hover:bg-amber-100',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Pretendard Variable"', 'Pretendard', '-apple-system', 'BlinkMacSystemFont', 'system-ui', 'Roboto', '"Helvetica Neue"', '"Segoe UI"', '"Apple SD Gothic Neo"', '"Noto Sans KR"', 'sans-serif'],
      },
      colors: {
        brand: {
          50: '#f0fdfa',
          100: '#ccfbf1',
          500: '#14b8a6',
          600: '#0f766e',
          700: '#115e59',
        },
      },
    },
  },
};
