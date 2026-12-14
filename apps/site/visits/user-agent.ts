const browsers = [
  [/\b(?:Edg|EdgA|EdgiOS|Edge)\//i, 'Edge'],
  [/\b(?:OPR|Opera)\//i, 'Opera'],
  [/\bSamsungBrowser\//i, 'Samsung Internet'],
  [/\b(?:Firefox|FxiOS)\//i, 'Firefox'],
  [/\b(?:Chrome|CriOS|Chromium)\//i, 'Chrome'],
  [/\bSafari\//i, 'Safari'],
] as const;

export function browserName(agent: string) {
  return browsers.find(([pattern]) => pattern.test(agent))?.[1] ?? 'Unknown';
}

function withVersion(name: string, version?: string) {
  return version ? `${name} ${version.replaceAll('_', '.')}` : name;
}

function browserLabel(agent: string, browser: string) {
  const pattern = browser === 'Safari' ? /\bVersion\//i : browsers.find(([, name]) => name === browser)?.[0];
  const token = pattern?.exec(agent);
  const version = token && agent.slice(token.index + token[0].length).match(/^\d+(?:\.\d+)*(?=\s|$|[;)])/);
  const number = version?.[0];
  return withVersion(browser, browser === 'Chrome' ? number?.replace(/\.0\.0\.0$/, '') : number);
}

function operatingSystem(agent: string) {
  if (/\b(iPhone|iPad|iPod)\b/i.test(agent)) {
    return withVersion(/\biPad\b/i.test(agent) ? 'iPadOS' : 'iOS', agent.match(/\bOS (\d+(?:[_.]\d+)*)/i)?.[1]);
  }
  // Chromium freezes the Android version and model in reduced User-Agent strings.
  if (/\bAndroid 10; K\)/i.test(agent)) return 'Android';
  if (/\bAndroid\b/i.test(agent)) return withVersion('Android', agent.match(/\bAndroid (\d+(?:\.\d+)*)/i)?.[1]);
  if (/\bWindows\b/i.test(agent)) {
    const nt = agent.match(/\bWindows NT (\d+(?:\.\d+)*)/i)?.[1];
    return nt ? withVersion('Windows NT', nt) : 'Windows';
  }
  if (/\bMacintosh\b/i.test(agent)) return withVersion('macOS', agent.match(/Mac OS X (\d+(?:[_.]\d+)*)/i)?.[1]);
  if (/\bCrOS\b/i.test(agent)) return withVersion('ChromeOS', agent.match(/CrOS \S+ (\d+(?:\.\d+)*)/i)?.[1]);
  return /\bLinux\b/i.test(agent) ? 'Linux' : 'Unknown';
}

function reportedModel(agent: string) {
  const apple = agent.match(/\b(iPhone|iPad|iPod)\b/i);
  if (apple) return apple[1];
  if (!/\bAndroid\b/i.test(agent)) return null;
  const model = agent.match(/\bAndroid [\d.]+;\s*(?:[a-z]{2}-[a-z]{2};\s*)?([\w .+-]{2,64}?)(?: Build\/|\))/i)?.[1].trim();
  return model && !/^(?:K|wv|Mobile|Tablet|[a-z]{2}-[a-z]{2})$/i.test(model) ? model : 'Android';
}

export function deviceDetails({ userAgent, device, browser }: { userAgent: string; device: string; browser: string }) {
  const type = device === 'Mobile' ? 'Phone' : device === 'Desktop' ? 'Computer' : device;
  const model = reportedModel(userAgent);
  return {
    device: model ? `${model} · ${type}` : type,
    os: operatingSystem(userAgent),
    browser: browserLabel(userAgent, browser),
  };
}
