using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using CalendarNotes.Plugin.Models;
using Newtonsoft.Json;

namespace CalendarNotes.Plugin.Services
{
    public sealed class FileNoteRepository : INoteRepository
    {
        private readonly string _path;

        public FileNoteRepository()
            : this(DefaultPath())
        {
        }

        public FileNoteRepository(string path)
        {
            if (string.IsNullOrWhiteSpace(path)) throw new ArgumentException("path is required", "path");
            _path = path;
        }

        public string Path
        {
            get { return _path; }
        }

        public static string DefaultPath()
        {
            var folder = System.IO.Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "CalendarNotes");
            return System.IO.Path.Combine(folder, "notes.json");
        }

        public IList<Note> LoadAll()
        {
            if (!File.Exists(_path)) return new List<Note>();
            try
            {
                var json = File.ReadAllText(_path, Encoding.UTF8);
                if (string.IsNullOrWhiteSpace(json)) return new List<Note>();
                var notes = JsonConvert.DeserializeObject<List<Note>>(json);
                if (notes == null) return new List<Note>();
                var cleaned = new List<Note>();
                foreach (var note in notes)
                {
                    if (note == null || string.IsNullOrWhiteSpace(note.Id)) continue;
                    if (note.Title == null) note.Title = "";
                    if (note.Content == null) note.Content = "";
                    if (note.Date == null) note.Date = "";
                    if (note.UpdatedAt == null) note.UpdatedAt = "";
                    cleaned.Add(note);
                }
                return cleaned;
            }
            catch (JsonException)
            {
                return new List<Note>();
            }
            catch (IOException)
            {
                return new List<Note>();
            }
        }

        public void SaveAll(IList<Note> notes)
        {
            if (notes == null) throw new ArgumentNullException("notes");
            var folder = System.IO.Path.GetDirectoryName(_path);
            if (!string.IsNullOrEmpty(folder)) Directory.CreateDirectory(folder);
            var copy = notes.Where(note => note != null).ToList();
            var json = JsonConvert.SerializeObject(copy, Formatting.Indented);
            File.WriteAllText(_path, json, new UTF8Encoding(false));
        }
    }
}
