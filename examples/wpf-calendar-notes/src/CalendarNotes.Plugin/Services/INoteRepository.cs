using System.Collections.Generic;
using CalendarNotes.Plugin.Models;

namespace CalendarNotes.Plugin.Services
{
    public interface INoteRepository
    {
        IList<Note> LoadAll();

        void SaveAll(IList<Note> notes);
    }
}
