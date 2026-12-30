import { createRoot } from 'react-dom/client';
import { EuiProvider } from '@elastic/eui';
import { EuiThemeBorealis } from '@elastic/eui-theme-borealis';
import { appendIconComponentCache } from '@elastic/eui/es/components/icon/icon';
import { icon as check } from '@elastic/eui/es/components/icon/assets/check';
import { icon as chevronSingleDown } from '@elastic/eui/es/components/icon/assets/chevron_single_down';
import { icon as chevronSingleRight } from '@elastic/eui/es/components/icon/assets/chevron_single_right';
import { icon as clock } from '@elastic/eui/es/components/icon/assets/clock';
import { icon as copy } from '@elastic/eui/es/components/icon/assets/copy';
import { icon as cross } from '@elastic/eui/es/components/icon/assets/cross';
import { icon as dot } from '@elastic/eui/es/components/icon/assets/dot';
import { icon as empty } from '@elastic/eui/es/components/icon/assets/empty';
import { icon as eraser } from '@elastic/eui/es/components/icon/assets/eraser';
import { icon as error } from '@elastic/eui/es/components/icon/assets/error';
import { icon as external } from '@elastic/eui/es/components/icon/assets/external';
import { icon as info } from '@elastic/eui/es/components/icon/assets/info';
import { icon as logoObservability } from '@elastic/eui/es/components/icon/assets/logo_observability';
import { icon as magnify } from '@elastic/eui/es/components/icon/assets/magnify';
import { icon as play } from '@elastic/eui/es/components/icon/assets/play';
import { icon as refresh } from '@elastic/eui/es/components/icon/assets/refresh';
import { icon as sparkles } from '@elastic/eui/es/components/icon/assets/sparkles';
import { icon as stop } from '@elastic/eui/es/components/icon/assets/stop';
import { icon as trash } from '@elastic/eui/es/components/icon/assets/trash';
import { icon as warning } from '@elastic/eui/es/components/icon/assets/warning';
import { App } from './App.tsx';

// EUI loads icons with dynamic imports, which a single bundle can't follow. Register the
// icons this page (and the EUI components it uses) need up front.
appendIconComponentCache({
  check,
  chevronSingleDown,
  chevronSingleRight,
  clock,
  copy,
  cross,
  dot,
  empty,
  eraser,
  error,
  external,
  info,
  logoObservability,
  magnify,
  search: magnify,
  play,
  refresh,
  sparkles,
  stop,
  trash,
  warning,
});

createRoot(document.getElementById('root')!).render(
  <EuiProvider theme={EuiThemeBorealis} colorMode="light">
    <App />
  </EuiProvider>
);
