import { useState } from 'react';
import type { CreatorAccount } from '../shared/types';

interface AccountAvatarProps {
  account: Pick<CreatorAccount, 'displayName' | 'avatarUrl' | 'avatarInitials' | 'avatarTone'>;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_MAP = {
  sm: 'w-8 h-8 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
};

export function AccountAvatar({ account, size = 'md' }: AccountAvatarProps) {
  const [failed, setFailed] = useState(false);

  if (account.avatarUrl && !failed) {
    return (
      <img
        src={account.avatarUrl}
        alt={account.displayName}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${SIZE_MAP[size]} rounded-lg object-cover shrink-0 border border-[#222B38] bg-[#171E29]`}
      />
    );
  }

  return (
    <div
      style={{ backgroundColor: account.avatarTone }}
      aria-label={account.displayName}
      className={`${SIZE_MAP[size]} rounded-lg shrink-0 flex items-center justify-center font-semibold tracking-tight text-slate-100 border border-[#2E3A4B]`}
    >
      {account.avatarInitials}
    </div>
  );
}
