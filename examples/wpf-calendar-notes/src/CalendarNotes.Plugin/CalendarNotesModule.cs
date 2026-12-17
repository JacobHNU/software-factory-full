using CalendarNotes.Plugin.Views;
using Prism.Ioc;
using Prism.Modularity;

namespace CalendarNotes.Plugin
{
    public class CalendarNotesModule : IModule
    {
        public void OnInitialized(IContainerProvider containerProvider)
        {
        }

        public void RegisterTypes(IContainerRegistry containerRegistry)
        {
            containerRegistry.RegisterForNavigation<CalendarNotesView>();
        }
    }
}
