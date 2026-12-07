chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch(() => {
    // Older Chrome versions ignore setPanelBehavior gracefully
  });

function broadcastActiveTab(tab) {
  if (!tab || (!tab.title && !tab.url)) return;
  chrome.runtime
    .sendMessage({
      type: "KINDRED_ACTIVE_TAB",
      payload: {
        title: tab.title || "",
        url: tab.url || "",
      },
    })
    .catch(() => {
      // Side panel not open yet
    });
}

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    broadcastActiveTab(tab);
  } catch {
    // Ignore restricted/closed tab
  }
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (tab.active && (changeInfo.title || changeInfo.url || changeInfo.status === "complete")) {
    broadcastActiveTab(tab);
  }
});
