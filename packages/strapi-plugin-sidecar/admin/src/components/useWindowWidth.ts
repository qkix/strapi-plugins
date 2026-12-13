import * as React from 'react';

export const useWindowWidth = (): number => {
  const [width, setWidth] = React.useState(window.innerWidth);
  React.useEffect(() => {
    const update = () => setWidth(window.innerWidth);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return width;
};
