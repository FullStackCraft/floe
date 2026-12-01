import React, { useEffect, useState } from 'react';
import Simulator from './react';
import { loadExampleData } from './strategies';
import type { Dataset } from './strategies';

export default function App() {
  const [data, setData] = useState<Dataset>();
  useEffect(() => {
    loadExampleData().then(setData);
  }, []);
  return data ? <Simulator data={data} /> : <p>Fetching the latest AAPL price…</p>;
}
