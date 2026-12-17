using System;
using System.Collections.Generic;
using System.IO;
using CalendarNotes.Plugin.Models;
using CalendarNotes.Plugin.Services;
using Microsoft.VisualStudio.TestTools.UnitTesting;

namespace CalendarNotes.Tests
{
    [TestClass]
    public class FileNoteRepositoryTests
    {
        private readonly List<string> _directories = new List<string>();

        [TestCleanup]
        public void Cleanup()
        {
            foreach (var directory in _directories)
            {
                if (Directory.Exists(directory)) Directory.Delete(directory, true);
            }
        }

        [TestMethod]
        public void MissingFileLoadsEmptyList()
        {
            var repository = new FileNoteRepository(NewPath());

            var notes = repository.LoadAll();

            Assert.AreEqual(0, notes.Count);
            Assert.IsFalse(File.Exists(repository.Path));
        }

        [TestMethod]
        public void EmptyAndCorruptFilesLoadEmptyList()
        {
            var emptyPath = NewPath();
            WriteFixture(emptyPath, "   ");
            Assert.AreEqual(0, new FileNoteRepository(emptyPath).LoadAll().Count);

            var corruptPath = NewPath();
            WriteFixture(corruptPath, "{not-json");
            Assert.AreEqual(0, new FileNoteRepository(corruptPath).LoadAll().Count);
        }

        [TestMethod]
        public void SaveCreatesDirectoriesAndRoundTripsChineseText()
        {
            var path = NewPath();
            var repository = new FileNoteRepository(path);
            repository.SaveAll(new List<Note>
            {
                new Note
                {
                    Id = "n1",
                    Date = "2026-12-17",
                    Title = "周会",
                    Content = "第一行\n第二行",
                    UpdatedAt = "2026-12-17 09:30:00"
                }
            });

            Assert.IsTrue(File.Exists(path));
            var loaded = new FileNoteRepository(path).LoadAll();
            Assert.AreEqual(1, loaded.Count);
            Assert.AreEqual("n1", loaded[0].Id);
            Assert.AreEqual("2026-12-17", loaded[0].Date);
            Assert.AreEqual("周会", loaded[0].Title);
            Assert.AreEqual("第一行\n第二行", loaded[0].Content);
            Assert.AreEqual("2026-12-17 09:30:00", loaded[0].UpdatedAt);
        }

        [TestMethod]
        public void SaveAllReplacesPreviousNotesAndDropsBlankIds()
        {
            var path = NewPath();
            var repository = new FileNoteRepository(path);
            repository.SaveAll(new List<Note>
            {
                new Note { Id = "keep", Date = "2026-01-02", Title = "旧", Content = "旧正文", UpdatedAt = "2026-01-02 00:00:00" }
            });
            repository.SaveAll(new List<Note>
            {
                new Note { Id = "   ", Date = "2026-01-03", Title = "丢掉", Content = "", UpdatedAt = "" },
                new Note { Id = "next", Date = "2026-01-03", Title = "新", Content = "新正文", UpdatedAt = "2026-01-03 08:00:00" }
            });

            var loaded = repository.LoadAll();
            Assert.AreEqual(1, loaded.Count);
            Assert.AreEqual("next", loaded[0].Id);
            Assert.AreEqual("新", loaded[0].Title);
        }

        [TestMethod]
        public void SaveAllRejectsNullAndEmptyPath()
        {
            var repository = new FileNoteRepository(NewPath());
            Assert.ThrowsException<ArgumentNullException>(() => repository.SaveAll(null));
            Assert.ThrowsException<ArgumentException>(() => new FileNoteRepository("  "));
        }

        [TestMethod]
        public void DefaultPathLivesUnderLocalApplicationData()
        {
            var path = FileNoteRepository.DefaultPath();
            StringAssert.Contains(path, "CalendarNotes");
            StringAssert.EndsWith(path, "notes.json");
        }

        private string NewPath()
        {
            var directory = Path.Combine(Path.GetTempPath(), "calendar-notes-repo", Guid.NewGuid().ToString("N"));
            _directories.Add(directory);
            return Path.Combine(directory, "nested", "notes.json");
        }

        private static void WriteFixture(string path, string contents)
        {
            var folder = Path.GetDirectoryName(path);
            if (!string.IsNullOrEmpty(folder)) Directory.CreateDirectory(folder);
            File.WriteAllText(path, contents);
        }
    }
}
