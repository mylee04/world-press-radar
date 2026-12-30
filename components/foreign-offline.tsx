import { createRoot } from 'react-dom/client';
import { ForeignDesk } from './foreign-desk';

createRoot(document.getElementById('desk')!).render(<ForeignDesk mode="offline" />);
