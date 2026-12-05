import { buildJoinUrl, parseJoinInviteInput } from '@/lib/joinLink';

describe('joinLink', () => {
  it('builds a clean join URL for production and dev apps', () => {
    expect(buildJoinUrl('aqs-591a66', 'vwqq 5s92')).toBe(
      'https://aquasense.quantumclk.tech/join?id=AQS-591A66&code=VWQQ5S92',
    );
    expect(buildJoinUrl('AQS-591A66', 'VWQQ5S92', true)).toBe(
      'https://aquasense.quantumclk.tech/join?id=AQS-591A66&code=VWQQ5S92&app=dev',
    );
  });

  it('parses https join links, custom app schemes, and JSON share QRs', () => {
    expect(
      parseJoinInviteInput('https://aquasense.quantumclk.tech/join?id=aqs-591a66&code=vwqq5s92&app=dev'),
    ).toEqual({ deviceId: 'AQS-591A66', code: 'VWQQ5S92' });

    expect(parseJoinInviteInput('aquasense-dev://join?id=AQS-591A66&code=VWQQ5S92')).toEqual({
      deviceId: 'AQS-591A66',
      code: 'VWQQ5S92',
    });

    expect(parseJoinInviteInput('aquasense://join?id=AQS-591A66&code=C2345678')).toEqual({
      deviceId: 'AQS-591A66',
      code: 'C2345678',
    });

    expect(parseJoinInviteInput('{"deviceId":"AQS-591A66","code":"VWQQ5S92"}')).toEqual({
      deviceId: 'AQS-591A66',
      code: 'VWQQ5S92',
    });
  });

  it('rejects unrelated URLs, claim QRs, or malformed IDs/codes', () => {
    expect(
      parseJoinInviteInput('{"deviceId":"AQS-591A66","claim":"ABC12345"}'),
    ).toBeNull();
    expect(
      parseJoinInviteInput('https://aquasense.quantumclk.tech/?id=AQS-591A66&code=VWQQ5S92'),
    ).toBeNull();
    expect(
      parseJoinInviteInput('https://aquasense.quantumclk.tech/join?id=BAD&code=VWQQ5S92'),
    ).toBeNull();
    expect(
      parseJoinInviteInput('https://aquasense.quantumclk.tech/join?id=AQS-591A66&code=SHORT'),
    ).toBeNull();
  });
});
