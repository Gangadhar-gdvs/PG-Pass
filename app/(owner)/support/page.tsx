'use client';

import { errorMessage } from '@/lib/utils';
import { apiPost } from '@/lib/client/api';
import React, { useEffect } from 'react';
import { useOwnerSession } from '@/hooks/useOwner';
import { SupportChat } from '@/components/support/SupportChat';
import { SupportLink } from '@/components/ui/support-link';
import { PageHeader } from '@/components/ui/dashboard-kit';
import toast from 'react-hot-toast';

export default function OwnerSupportPage() {
  const { ownerId } = useOwnerSession();

  // Clear the owner's unread badge whenever they open the chat.
  const markRead = () => {
    fetch('/api/support/messages', { method: 'PATCH' }).catch(() => {});
  };
  useEffect(() => {
    markRead();
  }, []);

  const send = async (text: string) => {
    try {
      await apiPost('/api/support/messages', { text });
    } catch (e) {
      // Surface the error AND rethrow so SupportChat keeps the unsent text.
      toast.error(errorMessage(e, 'Could not send message'));
      throw e;
    }
  };

  return (
    // Fixed height + inner min-h-0 means ONLY the chat message list scrolls —
    // the page itself never scrolls. The global app header (logo·bell·profile)
    // sits ABOVE <main> and reserves its own height + top safe-area, so we
    // subtract: the header (~3.25rem) + top inset, the floating bottom tab bar
    // (~6rem) + bottom inset. Mobile cancels the shell's top padding (-mt-3, which
    // matches <main>'s pt-3) so the chat card gets every available pixel; desktop
    // is a centred column.
    <div className="-mt-3 md:mx-auto md:mt-0 md:max-w-2xl flex flex-col gap-3 md:gap-4 py-3 md:py-0 h-[calc(100dvh-3.25rem-env(safe-area-inset-top)-6rem-env(safe-area-inset-bottom))] md:h-[calc(100dvh-4rem)]">
      <PageHeader
        icon="bell-purple"
        tint="violet"
        title="Support"
        subtitle="Chat directly with the PG-Pass team"
        className="shrink-0"
      />

      <div className="app-card flex-1 min-h-0 flex flex-col overflow-hidden">
        <SupportChat
          threadOwnerId={ownerId}
          viewerSide="owner"
          onSend={send}
          onOpen={markRead}
          emptyHint="Have an issue or question? Send us a message and we'll reply here. Replies appear live."
        />
      </div>

      <div className="shrink-0 text-center">
        <SupportLink />
      </div>
    </div>
  );
}
