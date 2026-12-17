using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using CalendarNotes.Plugin.Models;
using CalendarNotes.Plugin.Services;
using CalendarNotes.Plugin.ViewModels;
using Microsoft.VisualStudio.TestTools.UnitTesting;

namespace CalendarNotes.Tests
{
    [TestClass]
    public class CalendarNotesViewModelTests
    {
        private readonly List<string> _files = new List<string>();

        [TestCleanup]
        public void Cleanup()
        {
            foreach (var file in _files)
            {
                if (File.Exists(file)) File.Delete(file);
                var directory = Path.GetDirectoryName(file);
                if (!string.IsNullOrEmpty(directory) && Directory.Exists(directory))
                {
                    try
                    {
                        Directory.Delete(directory, true);
                    }
                    catch (IOException)
                    {
                    }
                }
            }
        }

        [TestMethod]
        public void SelectedDateDefaultsToTodayAndMissingFileLoadsNoNotes()
        {
            var vm = new CalendarNotesViewModel(new FileNoteRepository(TempFile()));

            Assert.AreEqual(DateTime.Today, vm.SelectedDate.Date);
            Assert.AreEqual(0, vm.Notes.Count);
            Assert.AreEqual(0, vm.MarkedDateCount);
            StringAssert.Contains(vm.StatusText, "还没有记事");
        }

        [TestMethod]
        public void SwitchingDateLoadsOnlyMatchingNotes()
        {
            var vm = SeededViewModel();

            vm.SelectedDate = new DateTime(2026, 12, 15);
            Assert.AreEqual(1, vm.Notes.Count);
            Assert.AreEqual("评审", vm.Notes[0].Title);
            Assert.AreEqual("2026-12-15", vm.Notes[0].Date);

            vm.SelectedDate = new DateTime(2026, 12, 17);
            Assert.AreEqual(2, vm.Notes.Count);
            CollectionAssert.AreEquivalent(
                new[] { "会议", "备忘" },
                vm.Notes.Select(note => note.Title).ToList());
            Assert.IsFalse(vm.Notes.Any(note => note.Date != "2026-12-17"));
        }

        [TestMethod]
        public void CreateSaveAndDeletePersistAcrossRepositories()
        {
            var path = TempFile();
            var vm = new CalendarNotesViewModel(new FileNoteRepository(path));
            vm.SelectedDate = new DateTime(2026, 4, 2);
            vm.CreateNoteCommand.Execute();
            vm.EditorTitle = "出差";
            vm.EditorContent = "第一行\n第二行";
            vm.SaveNoteCommand.Execute();

            Assert.IsTrue(File.Exists(path));
            var reloaded = new CalendarNotesViewModel(new FileNoteRepository(path));
            reloaded.SelectedDate = new DateTime(2026, 4, 2);
            Assert.AreEqual(1, reloaded.Notes.Count);
            Assert.AreEqual("出差", reloaded.Notes[0].Title);
            Assert.AreEqual("第一行\n第二行", reloaded.Notes[0].Content);
            Assert.AreEqual("2026-04-02", reloaded.Notes[0].Date);
            Assert.IsFalse(string.IsNullOrWhiteSpace(reloaded.Notes[0].UpdatedAt));

            reloaded.SelectedNote = reloaded.Notes[0];
            reloaded.DeleteNoteCommand.Execute();
            var afterDelete = new CalendarNotesViewModel(new FileNoteRepository(path));
            afterDelete.SelectedDate = new DateTime(2026, 4, 2);
            Assert.AreEqual(0, afterDelete.Notes.Count);
        }

        [TestMethod]
        public void SearchFiltersAcrossDatesAndBlankQueryReturnsToSelectedDate()
        {
            var vm = SeededViewModel();
            vm.SelectedDate = new DateTime(2026, 12, 17);

            vm.SearchText = "周报";
            Assert.AreEqual(1, vm.Notes.Count);
            Assert.AreEqual("会议", vm.Notes[0].Title);
            Assert.AreEqual("2026-12-17", vm.Notes[0].Date);

            vm.SearchText = "设计";
            Assert.AreEqual(1, vm.Notes.Count);
            Assert.AreEqual("2026-12-15", vm.Notes[0].Date);

            vm.SearchText = "does-not-exist";
            Assert.AreEqual(0, vm.Notes.Count);
            StringAssert.Contains(vm.StatusText, "没有匹配");

            vm.SearchText = "MEETING";
            Assert.AreEqual(1, vm.Notes.Count);
            Assert.AreEqual("备忘", vm.Notes[0].Title);

            vm.SearchText = "   ";
            Assert.AreEqual(2, vm.Notes.Count);
            Assert.IsTrue(vm.Notes.All(note => note.Date == "2026-12-17"));
        }

        [TestMethod]
        public void TodayCommandSelectsTodayAndClearsSearch()
        {
            var vm = SeededViewModel();
            vm.SelectedDate = new DateTime(2020, 1, 2);
            vm.SearchText = "周报";

            vm.TodayCommand.Execute();

            Assert.AreEqual(DateTime.Today, vm.SelectedDate.Date);
            Assert.AreEqual("", vm.SearchText);
            Assert.IsFalse(vm.Notes.Any(note => note.Date != DateTime.Today.ToString("yyyy-MM-dd")));
        }

        [TestMethod]
        public void TodayCommandOnTodayStillClearsSearch()
        {
            var vm = SeededViewModel();
            vm.SelectedDate = DateTime.Today;
            vm.SearchText = "周报";

            vm.TodayCommand.Execute();

            Assert.AreEqual(DateTime.Today, vm.SelectedDate.Date);
            Assert.AreEqual("", vm.SearchText);
        }

        [TestMethod]
        public void SaveAndDeleteWithoutSelectionDoNotThrow()
        {
            var vm = new CalendarNotesViewModel(new MemoryNoteRepository());

            vm.SaveNoteCommand.Execute();
            vm.DeleteNoteCommand.Execute();

            Assert.AreEqual(0, vm.Notes.Count);
            Assert.IsNull(vm.SelectedNote);
        }

        [TestMethod]
        public void EmptyTitleIsStoredAndShownAsPlaceholder()
        {
            var vm = new CalendarNotesViewModel(new MemoryNoteRepository());
            vm.SelectedDate = new DateTime(2026, 8, 1);
            vm.CreateNoteCommand.Execute();
            vm.EditorTitle = "   ";
            vm.EditorContent = "只有正文";
            vm.SaveNoteCommand.Execute();

            Assert.AreEqual(1, vm.Notes.Count);
            Assert.AreEqual("   ", vm.Notes[0].Title);
            Assert.AreEqual("（无标题）", vm.Notes[0].DisplayTitle);
            Assert.AreEqual("只有正文", vm.Notes[0].Content);
        }

        [TestMethod]
        public void MarkedDatesSummarizeCountsAndSelectingOneJumpsTheCalendar()
        {
            var vm = SeededViewModel();
            vm.SelectedDate = new DateTime(2026, 1, 1);

            Assert.AreEqual(2, vm.MarkedDateCount);
            var december = vm.MarkedDates.First(item => item.Date == "2026-12-17");
            Assert.AreEqual(2, december.Count);
            StringAssert.Contains(december.Label, "2026-12-17");

            vm.SelectedMark = december;

            Assert.AreEqual(new DateTime(2026, 12, 17), vm.SelectedDate.Date);
            Assert.AreEqual(2, vm.Notes.Count);
        }

        [TestMethod]
        public void ChangingDateClearsAnActiveSearch()
        {
            var vm = SeededViewModel();
            vm.SearchText = "周报";
            Assert.AreEqual(1, vm.Notes.Count);

            vm.SelectedDate = new DateTime(2026, 12, 15);

            Assert.AreEqual("", vm.SearchText);
            Assert.AreEqual(1, vm.Notes.Count);
            Assert.AreEqual("评审", vm.Notes[0].Title);
        }

        private CalendarNotesViewModel SeededViewModel()
        {
            var repo = new MemoryNoteRepository(new[]
            {
                new Note { Id = "a", Date = "2026-12-15", Title = "评审", Content = "看设计", UpdatedAt = "2026-12-15 09:00:00" },
                new Note { Id = "b", Date = "2026-12-17", Title = "会议", Content = "带上周报", UpdatedAt = "2026-12-17 10:00:00" },
                new Note { Id = "c", Date = "2026-12-17", Title = "备忘", Content = "Meeting notes", UpdatedAt = "2026-12-17 11:00:00" }
            });
            return new CalendarNotesViewModel(repo);
        }

        private string TempFile()
        {
            var directory = Path.Combine(Path.GetTempPath(), "calendar-notes-tests", Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(directory);
            var file = Path.Combine(directory, "notes.json");
            _files.Add(file);
            return file;
        }
    }

    internal sealed class MemoryNoteRepository : INoteRepository
    {
        private List<Note> _notes;

        public MemoryNoteRepository()
        {
            _notes = new List<Note>();
        }

        public MemoryNoteRepository(IEnumerable<Note> seed)
        {
            _notes = seed.Select(Clone).ToList();
        }

        public IList<Note> LoadAll()
        {
            return _notes.Select(Clone).ToList();
        }

        public void SaveAll(IList<Note> notes)
        {
            if (notes == null) throw new ArgumentNullException("notes");
            _notes = notes.Select(Clone).ToList();
        }

        private static Note Clone(Note note)
        {
            return new Note
            {
                Id = note.Id,
                Date = note.Date,
                Title = note.Title,
                Content = note.Content,
                UpdatedAt = note.UpdatedAt
            };
        }
    }
}
