import { expect, test } from 'bun:test';
import { browserName, deviceDetails } from './user-agent';

test.each([
  [
    '(iPhone; CPU iPhone OS 17_4 like Mac OS X) Version/17.4 Mobile/15E148 Safari/604.1',
    'Mobile',
    'iPhone · Phone',
    'iOS 17.4',
    'Safari 17.4',
  ],
  ['(iPad; CPU OS 16_1 like Mac OS X) CriOS/105.2 Mobile Safari/605.1', 'Tablet', 'iPad · Tablet', 'iPadOS 16.1', 'Chrome 105.2'],
  [
    '(Linux; Android 13; Pixel 7 Pro Build/TQ1A.123; wv) Chrome/120.1 Mobile Safari/537.36',
    'Mobile',
    'Pixel 7 Pro · Phone',
    'Android 13',
    'Chrome 120.1',
  ],
  ['(Linux; Android 12; SM-G991B) SamsungBrowser/22.0 Chrome/110.0', 'Mobile', 'SM-G991B · Phone', 'Android 12', 'Samsung Internet 22.0'],
  ['(Linux; Android 10; K) Chrome/131.0.0.0 Mobile', 'Mobile', 'Android · Phone', 'Android', 'Chrome 131'],
  ['(Linux; Android 10; Pixel 3) Chrome/85.0.4183.81 Mobile', 'Mobile', 'Pixel 3 · Phone', 'Android 10', 'Chrome 85.0.4183.81'],
  ['(Linux; Android 11; <img src=x> Build/ABC) Chrome/bad', 'Tablet', 'Android · Tablet', 'Android 11', 'Chrome'],
  ['(Windows NT 10.0; Win64; x64) Chrome/121.0 Safari/537.36 Edg/121.5', 'Desktop', 'Computer', 'Windows NT 10.0', 'Edge 121.5'],
  ['(Macintosh; Intel Mac OS X 10_15_7) Safari/605.1', 'Desktop', 'Computer', 'macOS 10.15.7', 'Safari'],
  ['(X11; Linux x86_64) Firefox/130.1', 'Desktop', 'Computer', 'Linux', 'Firefox 130.1'],
  ['', 'Unknown', 'Unknown', 'Unknown', 'Unknown'],
])('uses only reported device details from %s', (userAgent, device, label, os, browser) => {
  expect(deviceDetails({ userAgent, device, browser: browserName(userAgent) })).toEqual({ device: label, os, browser });
});
