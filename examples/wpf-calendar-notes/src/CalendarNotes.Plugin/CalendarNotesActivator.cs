using System;
using System.IO;
using CalendarNotes.Plugin.Services;
using UIShell.OSGi;

namespace CalendarNotes.Plugin
{
    public class CalendarNotesActivator : IBundleActivator
    {
        public void Start(IBundleContext context)
        {
            var folder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "CalendarNotes");
            var store = Path.Combine(folder, "notes.json");
            context.AddService(typeof(INoteRepository), new FileNoteRepository(store));
        }

        public void Stop(IBundleContext context)
        {
        }
    }
}
