import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles/base.css';
import './styles/layout.css';
import './styles/inbox.css';
import './styles/pages.css';
import './styles/site.css';

createRoot(document.getElementById('root')).render(<App />);
