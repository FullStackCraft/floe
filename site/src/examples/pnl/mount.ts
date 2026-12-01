import { mountSimulator } from './vanilla';
import { loadExampleData } from './strategies';

const app = document.getElementById('app')!;
app.textContent = 'Fetching the latest AAPL price…';
loadExampleData().then((data) => mountSimulator(app, data));
